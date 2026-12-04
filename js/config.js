/*
 * AC Transit Live Map configuration.
 *
 * WARNING: GitHub Pages is a public static host. Any API key placed in this
 * file is visible to anyone who visits the site. Restrict or rotate the key
 * if your API provider supports that. For a private key, use a serverless proxy.
 */
window.AC_TRANSIT_CONFIG = {
  apiKey: "751CFA9185B1A52B36F5CF6D61CF4464",
  // Confirm the endpoint and query parameter names against your AC Transit API account.
  vehicleEndpoint: "https://api.actransit.org/transit/actrealtime/vehicle",
  refreshSeconds: 15,
  // The sample request uses token + JSONP callback. Change if your API docs specify otherwise.
  apiKeyParameter: "token",
  callbackParameter: "callback",
  extraQuery: { tmres: "s" }
};
