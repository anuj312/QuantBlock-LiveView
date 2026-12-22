# QuantBlock Live View

Shows the Live Trader's page in any browser. **View only.** The Live Trader stays on your server and sends this app a copy
of the page. This app holds no Kite keys, never contacts your server, and cannot place, change or close a trade.

## Set it up once

1. **GitHub:** make a new **private** repository named `quantblock-live-view` (no README), then in Terminal:
   ```
   cd ~/Desktop/QuantyStudio/QuantBlock-LiveView
   git init -b main && git add . && git commit -m "Live View"
   git remote add origin https://github.com/YOUR_NAME/quantblock-live-view.git
   git push -u origin main
   ```
2. **Render:** New > Blueprint > pick the repository. Type a `VIEW_PASSWORD` (10 characters or more) when it asks. Render makes
   `PUSH_KEY` itself.
3. **Connect:** on Render open the app > Environment and copy `PUSH_KEY`. Then in Terminal:
   ```
   ssh -t root@YOUR_SERVER_IP "bash /opt/QuantBlock-LiveTrader/tools/live-view.sh"
   ```

Open the `onrender.com` address: any user name, and your `VIEW_PASSWORD`.

## Good to know

- Pictures are sent from 8 AM to 11 PM. At night Render's free app sleeps, and opening it takes about a minute.
- Every 2 seconds while somebody is looking, every 10 seconds in market hours otherwise, else once a minute.
- The line at the bottom says how old the picture is. Red = old: do not trust it, look in Kite.
- Ten wrong passwords lock that address out for ten minutes.
- Stop it: `bash tools/live-view.sh off` on the server, and suspend the app on Render.
