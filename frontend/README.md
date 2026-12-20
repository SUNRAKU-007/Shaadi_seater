# ShaadiSeater Frontend

Single-page Vite + React web app for the ShaadiSeater wedding seating planner.

## Prerequisites

- Node.js 18+ and npm

## Configuration

Copy `.env.example` to `.env.local` (optional — you can also enter or override the API URL on the sign-in screen):

```bash
cp .env.example .env.local
```

`VITE_API_URL` sets the default REST API base URL (without a trailing slash).

**Secrets:** Never place the API key in `.env` files or source code. Enter it on the sign-in screen; it is kept in `sessionStorage` for the current browser tab only.

## Local Development

The dev server runs strictly on `http://localhost:3000` to match the API's CORS configuration.

```bash
cd frontend
npm install
npm run dev
```

Open http://localhost:3000 in your browser.

## Production Build

```bash
cd frontend
npm run build
```

The production bundle is written to `frontend/dist/`.

## Manual Deploy to AWS Amplify

1. Make sure `VITE_API_URL` is set (either in `.env.local` or in your shell environment) and run `npm run build` inside `frontend/`.
2. Open the `frontend/dist/` folder and zip **the contents of `dist/`** (so `index.html` is at the root of the zip, not inside a `dist/` subfolder):
   - **Windows PowerShell:**
     ```powershell
     Compress-Archive -Path dist\* -DestinationPath shaadi-seater-dist.zip -Force
     ```
   - **macOS / Linux:**
     ```bash
     (cd dist && zip -r ../shaadi-seater-dist.zip .)
     ```
3. In the AWS Console, open **AWS Amplify** -> **Create new app** -> **Deploy without Git** (manual deploy).
4. Drag and drop `shaadi-seater-dist.zip`, give the app/branch a name, and click **Save and deploy**.
5. Ensure the deployed Amplify origin URL is allowed by your API's CORS configuration if different from `http://localhost:3000`.
