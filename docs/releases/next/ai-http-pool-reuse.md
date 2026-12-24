### Improved

- AI requests now share their HTTP connection pool, so consecutive requests to the same provider reuse keep-alive connections instead of opening a new connection each time. Changing the proxy still applies at once.
