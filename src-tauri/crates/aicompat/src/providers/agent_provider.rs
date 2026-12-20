//! One agent step against whichever provider a request goes to: picks the
//! dialect, plans the step's thinking parameters, and turns on the
//! provider's own web search in that dialect's shape.

use crate::agent::{AgentTurn, EventSink, ProviderEvent, StepResult, StepUsage, ToolSpec};
use crate::capabilities::{self, NativeSearch, Thinking, ThinkingLevel};
use crate::providers::anthropic::{self, AnthropicAuth};
use crate::providers::{custom, openai_api_key, openai_codex, openai_responses_compatible};

/// Where an agent step goes, with the credentials it needs.
#[derive(Clone)]
pub enum Endpoint {
    /// ChatGPT sign-in: the ChatGPT backend's Responses API.
    Codex {
        access_token: String,
        account_id: String,
        /// The `originator` header the ChatGPT backend expects.
        originator: String,
    },
    /// The public OpenAI Responses API, with an API key.
    OpenaiApiKey { api_key: String },
    /// Claude's Messages API, by sign-in or API key.
    Anthropic { auth: AnthropicAuth },
    /// An OpenAI-compatible Chat Completions server - a catalog provider or
    /// the user's custom endpoint.
    ChatCompletions {
        base_url: String,
        api_key: Option<String>,
        vendor: custom::Vendor,
        /// See `ProviderCaps::stream_usage`.
        stream_usage: bool,
    },
}

/// The provider, model and settings one agent request runs on. Built once
/// per request; [`AgentProvider::step`] is what the loop calls each step.
#[derive(Clone)]
pub struct AgentProvider {
    /// The catalog id - the capability table's key for thinking and search.
    pub id: String,
    pub model: String,
    pub endpoint: Endpoint,
    /// How hard the model thinks, planned per step.
    pub thinking: ThinkingLevel,
    /// The provider's own web search, when the request searches with it.
    pub native_search: Option<NativeSearch>,
    /// Live eval only: see [`Thinking::enforce_binding`].
    pub enforce_binding: bool,
}

impl AgentProvider {
    /// Whether a request that fails on this provider is answered again
    /// without tools. Not every OpenAI-compatible server implements `tools`
    /// correctly; the first-party APIs do, and their errors are real ones.
    pub fn falls_back_to_plain_chat(&self) -> bool {
        matches!(self.endpoint, Endpoint::ChatCompletions { .. })
    }

    /// One round trip: the model's answer to `history`, streamed through
    /// `on_event`, and the step's token usage where the provider reports it.
    /// Thinking parameters the provider refuses are dropped and the step resent.
    pub async fn step(
        &self,
        instructions: &str,
        history: &[AgentTurn],
        tools: &[ToolSpec],
        on_event: EventSink<'_>,
    ) -> Result<(StepResult, Option<StepUsage>), String> {
        let plan = Thinking {
            enforce_binding: self.enforce_binding,
            ..capabilities::plan(&self.id, &self.model, self.thinking)
        };
        capabilities::with_fallback(&self.id, &self.model, &plan, |plan| async move {
            self.step_once(instructions, history, tools, &plan, on_event)
                .await
        })
        .await
    }

    async fn step_once(
        &self,
        instructions: &str,
        history: &[AgentTurn],
        tools: &[ToolSpec],
        thinking: &Thinking,
        on_event: EventSink<'_>,
    ) -> Result<(StepResult, Option<StepUsage>), String> {
        let model = self.model.as_str();
        let searches = self.native_search.is_some();
        let step = match &self.endpoint {
            Endpoint::Codex {
                access_token,
                account_id,
                originator,
            } => {
                openai_codex::agent_step(
                    access_token,
                    account_id,
                    originator,
                    instructions,
                    history,
                    tools,
                    searches,
                    thinking,
                    model,
                    on_event,
                )
                .await
            }
            Endpoint::OpenaiApiKey { api_key } => {
                openai_api_key::agent_step(
                    api_key,
                    instructions,
                    history,
                    tools,
                    searches,
                    thinking,
                    model,
                    on_event,
                )
                .await
            }
            Endpoint::Anthropic { auth } => {
                return anthropic::agent_step(
                    auth,
                    instructions,
                    history,
                    tools,
                    searches,
                    thinking,
                    model,
                    on_event,
                )
                .await
                .map(|(step, usage)| (step, Some(usage)));
            }
            Endpoint::ChatCompletions {
                base_url,
                api_key,
                vendor,
                stream_usage,
            } => {
                let api_key = api_key.as_deref();
                // xAI searches only on its /responses endpoint.
                if self.native_search == Some(NativeSearch::CompatibleResponses) {
                    openai_responses_compatible::agent_step(
                        base_url,
                        api_key,
                        model,
                        instructions,
                        history,
                        tools,
                        true,
                        thinking,
                        on_event,
                    )
                    .await
                } else {
                    let native = match self.native_search {
                        Some(NativeSearch::ChatCompletions(switch)) => Some(switch),
                        _ => None,
                    };
                    // `stream` support varies across compatible servers even more than
                    // `tools` does, so a failed streamed step is retried once without
                    // streaming (and without thinking parameters, which some servers take
                    // only when streaming) - but only while nothing has reached the
                    // user yet: after events went out, a second attempt would duplicate
                    // or misplace what the first one showed.
                    let emitted = std::sync::atomic::AtomicBool::new(false);
                    let tracking = |event: ProviderEvent<'_>| {
                        emitted.store(true, std::sync::atomic::Ordering::Relaxed);
                        on_event(event);
                    };
                    let tracked: EventSink = &tracking;
                    match custom::agent_step_streaming(
                        base_url,
                        api_key,
                        model,
                        instructions,
                        history,
                        tools,
                        native,
                        *vendor,
                        thinking,
                        *stream_usage,
                        tracked,
                    )
                    .await
                    {
                        Ok(result) => Ok(result),
                        Err(error) if capabilities::is_thinking_refusal(&error) => Err(error),
                        Err(error) if emitted.load(std::sync::atomic::Ordering::Relaxed) => {
                            Err(error)
                        }
                        Err(_) => {
                            custom::agent_step(
                                base_url,
                                api_key,
                                model,
                                instructions,
                                history,
                                tools,
                                native,
                                *vendor,
                                &thinking.without_parameters(),
                                on_event,
                            )
                            .await
                        }
                    }
                }
            }
        };
        step
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn on(endpoint: Endpoint) -> AgentProvider {
        AgentProvider {
            id: "test".into(),
            model: "m".into(),
            endpoint,
            thinking: ThinkingLevel::Auto,
            native_search: None,
            enforce_binding: false,
        }
    }

    #[test]
    fn only_compatible_servers_fall_back_to_plain_chat() {
        assert!(on(Endpoint::ChatCompletions {
            base_url: "http://localhost:11434/v1".into(),
            api_key: None,
            vendor: custom::Vendor::Generic,
            stream_usage: false,
        })
        .falls_back_to_plain_chat());
        assert!(!on(Endpoint::Anthropic {
            auth: AnthropicAuth::ApiKey("k".into()),
        })
        .falls_back_to_plain_chat());
        assert!(!on(Endpoint::OpenaiApiKey {
            api_key: "k".into()
        })
        .falls_back_to_plain_chat());
    }

    /// A server answering each request with one prepared response, then
    /// closing the connection.
    fn serve(responses: Vec<Vec<u8>>) -> String {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        std::thread::spawn(move || {
            for response in responses {
                let Ok((mut socket, _)) = listener.accept() else {
                    return;
                };
                let mut buf = [0u8; 8192];
                let _ = socket.read(&mut buf);
                let _ = socket.write_all(&response);
                let _ = socket.flush();
            }
        });
        format!("http://{addr}/v1")
    }

    fn json_response(body: &str) -> Vec<u8> {
        format!(
            "HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
            body.len()
        )
        .into_bytes()
    }

    /// A stream that declares more bytes than it sends and then closes: the
    /// client sees it fail part-way through.
    fn broken_stream(chunk: &str) -> Vec<u8> {
        format!(
            "HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\ncontent-length: 5000\r\nconnection: close\r\n\r\n{chunk}"
        )
        .into_bytes()
    }

    fn step(provider: &AgentProvider) -> (Result<(StepResult, Option<StepUsage>), String>, usize) {
        let events = std::sync::atomic::AtomicUsize::new(0);
        let sink = |_event: ProviderEvent<'_>| {
            events.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        };
        let history = [AgentTurn::User {
            text: "hi".into(),
            images: Vec::new(),
        }];
        let result = crate::block_on(provider.step("be helpful", &history, &[], &sink));
        (result, events.load(std::sync::atomic::Ordering::Relaxed))
    }

    fn chat(base_url: String) -> AgentProvider {
        on(Endpoint::ChatCompletions {
            base_url,
            api_key: None,
            vendor: custom::Vendor::Generic,
            stream_usage: false,
        })
    }

    #[test]
    fn a_stream_that_already_showed_text_is_not_retried_without_streaming() {
        let base_url = serve(vec![broken_stream(
            "data: {\"choices\":[{\"delta\":{\"content\":\"Hi\"}}]}\n\n",
        )]);
        let (result, events) = step(&chat(base_url));
        assert!(events > 0, "the delta reached the sink");
        let error = match result {
            Err(error) => error,
            Ok(_) => panic!("no silent second attempt after events"),
        };
        assert!(error.contains("stream failed"), "{error}");
    }

    #[test]
    fn a_stream_that_failed_before_any_event_falls_back_to_plain_chat() {
        let base_url = serve(vec![
            broken_stream(""),
            json_response(r#"{"choices":[{"message":{"role":"assistant","content":"Done."}}]}"#),
        ]);
        let (result, events) = step(&chat(base_url));
        assert!(result.is_ok(), "{:?}", result.as_ref().err());
        assert_eq!(events, 0, "the plain answer came back in one piece");
    }
}
