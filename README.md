# AC Transit Live Bus Map

A static HTML/CSS/JavaScript map intended for GitHub Pages. It uses Leaflet and OpenStreetMap for the map display and requests vehicle data from the AC Transit API.

## Files

- `index.html` — page structure
- `css/style.css` — dashboard and map styling
- `js/config.js` — API key, endpoint, refresh interval and query settings
- `js/app.js` — API request, response normalization, route filter and bus markers

## Before publishing

1. Verify the vehicle endpoint and authentication parameter in the current [AC Transit API documentation](https://api.actransit.org/transit/Help).
2. Verify whether your API account supports JSONP. This starter uses a JSONP callback request to work around browser CORS restrictions.
3. Confirm the actual response field names. The app includes common field-name guesses, but the API response may require a small mapping adjustment in `js/app.js`.
4. Test locally using a local web server (for example, VS Code Live Server), rather than relying on opening `index.html` directly.
5. Publish the repository using GitHub Pages: Settings → Pages → Deploy from a branch → `main` → `/ (root)`.

## API key warning

GitHub Pages serves public files. The key in `js/config.js` is visible to every visitor and can be copied from the browser's developer tools or page source. Rotate the key if necessary and restrict it in the provider's dashboard if supported. For a private key, put the API request behind a serverless proxy and keep the secret in that provider's environment variables.

## Troubleshooting

- **Connection error:** check the endpoint, API key parameter, key permissions, network request and whether JSONP is supported.
- **API responds but no buses are recognized:** inspect the JSONP payload in the browser developer tools and adjust `normalizeVehicles()` / `normalizeVehicle()` in `js/app.js`.
- **No route values:** update the route field mapping to match the returned API fields.
- **Map tiles do not load:** check internet access and the browser console.

The project is a starter template; live data display is not guaranteed until the endpoint, authentication and response schema have been verified against your API account.


## Map styles

The dashboard now starts with **Esri World Street Map** and includes a **Map style** selector:
- CARTO Voyager
- Esri World Street Map
- CARTO Positron

These are third-party hosted basemaps. Their availability, terms and usage limits are controlled by their respective providers. Switching styles does not affect AC Transit vehicle data or markers.
