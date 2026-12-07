# NDSM Dashboard

The full setup guide is in the repository's README.md.

Quick reference:
- Open `http://<raspberry-pi-ip>:8080` on the iPad, then Share → Add to Home Screen.
- On first start the add-on creates `config.json` in the `addon_configs` folder, in the folder ending in `_ndsm_dashboard`. Edit it, then restart the add-on.
- No Home Assistant token is needed: the add-on uses Home Assistant's own API access.
- If the dashboard doesn't load, check the Log tab. A typo in `config.json` stops the add-on from starting.
