# QuantBlock Live View

Shows the Live Trader's page in any browser. The Live Trader stays on your server and sends this app its numbers. This app holds
no Kite keys and never contacts your server.

**View only, unless you switch on dragging the stop and target** of an open trade (below). It can never open a trade, use the
kill switch or log in to Kite.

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

## Drag the stop and target here too

```
ssh -t root@YOUR_SERVER_IP "bash /opt/QuantBlock-LiveTrader/tools/live-view.sh control"
```
Choose a second password, different from `VIEW_PASSWORD`. The page asks for it at the first change and forgets it after 30 minutes.
Render never gets it: your browser signs the change and your server checks it. The stop cannot go further away than the
strategy's first stop. Five wrong passwords lock changes for ten minutes. Back to view only: the same command with `control off`.

## After an update of the Live Trader's page

`public/index.html` is a copy of it. The bar at the bottom says so when it is older: copy it again and `git push`.

## Good to know

- The page is sent from 9 AM to 4 PM, India time. Outside that Render's free app sleeps, and opening it takes about a minute.
- Every 2 seconds while somebody is looking, every 10 seconds in market hours otherwise, else once a minute.
- The line at the bottom says how old the picture is. Red = old: do not trust it, look in Kite.
- Ten wrong passwords lock that address out for ten minutes.
- Stop it: `bash tools/live-view.sh off` on the server, and suspend the app on Render.
