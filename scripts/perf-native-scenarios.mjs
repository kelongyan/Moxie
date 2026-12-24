// Pure document builders for the native WebView2 benchmark
// (scripts/perf-native.mjs). No app or Node state is touched here.

export const BASE_SETTINGS = {
  language: "zh",
  languageChosen: true,
  onboardingShown: true,
  restoreSessionOnStartup: false,
  startPageOnLaunch: false,
  newDocumentMode: "tab",
  autosave: false,
  moxieAi: true,
  enableCompletion: false,
  enableGrammarCheck: false,
  enableDraftRecovery: false,
  frostedTitleBar: false,
};

export function plainParagraphs(blocks, needle = "") {
  const out = [];
  for (let i = 0; i < blocks; i++) {
    if (i % 25 === 0) out.push(`## 第${Math.floor(i / 25) + 1}节`);
    out.push(
      needle
        ? `城市更新段落 ${i}，${needle} 词频测试文本，街道与记忆相连。`
        : `城市更新不只是拆旧建新，很多居民已经在这里生活了几十年。第 ${i} 段正文。`,
    );
  }
  return out.join("\n\n") + "\n";
}

export function mixedDoc(blocks, footnotes = 0) {
  const out = [];
  for (let i = 0; i < blocks; i++) {
    if (i % 25 === 0) out.push(`## 第${Math.floor(i / 25) + 1}节`);
    if (footnotes) {
      out.push(
        `城市更新不只是拆旧建新[^f${i % footnotes}]，见 [链接${i}](https://example.com/${i}) 粗体 **重点${i}**。`,
      );
    } else if (i % 3 === 0) {
      out.push(
        `城市更新不只是拆旧建新[^ref]，见 [链接${i}](https://example.com/${i}) 公式 $x_{${i}}^2$ 粗体 **重点${i}** \`code${i}\`。`,
      );
    } else if (i % 15 === 5) {
      out.push(
        "```ts\nconst value = compute(1, 'alpha');\nfunction run(x: number) { return x * 2; }\n```",
      );
    } else {
      out.push(
        `城市更新不只是拆旧建新，很多居民已经在这里生活了几十年。第 ${i} 段普通正文。`,
      );
    }
  }
  if (footnotes)
    for (let i = 0; i < footnotes; i++)
      out.push(`[^f${i}]: 脚注内容 ${i}，解释这一段引用来源。`);
  return out.join("\n\n") + "\n";
}

export function coldDoc() {
  return "# 冷启动基准\n\n这是一段用于测量冷启动的小文档。\n";
}
