# Batter Route Monitor (Vercel website + Google Sheet backend)

```
Phone / Admin browser  ->  Vercel website (HTML + Bootstrap)  ->  /api/gas  ->  Google Apps Script  ->  Google Sheet
Traccar Client app (background GPS) ------------------------->  /api/traccar ->  Google Apps Script  ->  Google Sheet
```
Kilometres are calculated on the server, so they keep counting when the phone is locked
(as long as the background tracker app is running).

## 1. Google Sheet + Apps Script (backend)
1. Create a new Google Sheet. Open **Extensions > Apps Script**.
2. Delete everything in `Code.gs` and paste `backend/Code.gs`. Save.
   (If you used my earlier version: also delete the old `Index` HTML file.)
3. Choose function **setup** > **Run** > allow permissions.
   Running it again later is safe (it upgrades old sheets).
4. In the Sheet open **Settings** tab and copy the value of **ApiSecret**.
5. In the **Drivers** tab: set Name, PIN, Vehicle, Role (`admin` or `driver`), Active = YES,
   and a unique **TrackerID** for each driver (example `ravi-7k3q9x`, keep it hard to guess).
6. **Deploy > New deployment > Web app**: Execute as **Me**, Who has access **Anyone** > Deploy.
   Copy the Web app URL (ends with `/exec`).
   After any later code change: Deploy > Manage deployments > pencil > New version > Deploy.

## 2. Vercel (website)
1. Put this whole folder in a GitHub repository (or use the Vercel CLI: `npm i -g vercel` then `vercel --prod`).
2. Vercel > Add New Project > import the repo. Framework Preset: **Other**. No build command.
3. Project > Settings > Environment Variables, add:
   - `GAS_URL`    = the Apps Script Web app URL (ends with /exec)
   - `API_SECRET` = the ApiSecret value from the Settings sheet
4. Redeploy. Open `https://YOUR-SITE.vercel.app` and log in.
   Admin: your admin name + PIN. Drivers: their name + PIN.

## 3. Background tracking when the phone is locked (Traccar Client)
A website cannot read GPS when the screen is locked or another app is open; the phone stops it.
So drivers also install the free **Traccar Client** app (Android / iOS):
- Device identifier = the driver's **TrackerID** (from the Drivers sheet)
- Server URL        = `https://YOUR-SITE.vercel.app/api/traccar`
- Location accuracy = High. Allow location "All the time". Turn off battery optimization for the app.
- Service status = ON.
Then the driver starts the trip on the website, and may lock the phone or use other apps.
Points are only accepted while the driver has an ACTIVE trip.

Daily use: driver opens website > Start trip (packets loaded) > enters sales during the day >
Close tab: returned fresh / damaged > End trip.

## Tuning (top of Code.gs)
ACC_MAX (ignore weak GPS), MIN_MOVE_M (ignore parked drift), MAX_KMH (ignore jumps).

## Notes
- The Locations sheet grows ~500-1500 rows per driver per day. Archive it every month or two.
- PINs are plain text in the Sheet: keep the Sheet private.
