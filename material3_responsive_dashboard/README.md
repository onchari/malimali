# DevFlow Material 3-inspired Dashboard

A responsive HTML5/CSS3/vanilla JavaScript dashboard based on the supplied desktop + mobile reference.

## Run locally
1. Extract the ZIP.
2. Open `index.html` in a modern browser, or serve the folder with a local static server.
3. For example, with Node installed:
   ```bash
   npx serve .
   ```
   Or use Python:
   ```bash
   python -m http.server 8765
   ```

## Included interactions
- Responsive desktop sidebar and mobile bottom navigation
- Light/dark theme toggle (saved in localStorage)
- Project creation dialog
- Dashboard search filters the recent-project list; press Enter to show a search toast
- Notifications, period selector and navigation feedback
- `Ctrl/Cmd + K` focuses global search

## Notes
- This is a front-end starter/demo. It does not include authentication, a database, APIs, or persistent project records.
- Google Fonts and Material Symbols are loaded from Google Fonts, so those assets require internet access. The rest of the UI is local.
- Replace the demo labels, statistics and activity data with your own API data.
