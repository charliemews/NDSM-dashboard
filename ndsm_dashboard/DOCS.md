# NDSM Dashboard

Open `http://<raspberry-pi-ip>:8080` on the iPad, then Share → Add to Home Screen.

**Configuration:** on first start the add-on creates `config.json` in
`/addon_configs/<id>_ndsm_dashboard/`. You can reach that folder with the File editor
or Studio Code Server add-on, or over Samba. Edit the tiles there and restart the add-on.

No Home Assistant token is needed: the add-on uses Home Assistant's own API access.
