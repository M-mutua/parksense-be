# ParkSense frontend

Production React/Vite frontend for the ParkSense Supabase backend.

## Setup

From the repository root, keep the existing root `.env.local` file and run:

```sh
cd frontend
npm install
npm run dev
```

The Vite configuration reads these values from the repository-root `.env.local`:

```env
VITE_SUPABASE_URL=https://your-project.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=your-publishable-key
```

Only use the Supabase publishable/anon key here. Never place the secret/service-role key in this directory, browser code, or a frontend deployment.

## Production integration

The frontend uses `src/services/api.ts` as its backend boundary and calls Supabase directly with the publishable key. It currently uses the backend operations documented in `docs/frontend/FRONTEND_API.md`:

- Read parking locations.
- Read `bay_status` for live bay availability.
- Create a ticket with `issue_ticket`.
- Reserve a bay with `reserve_bay`.
- Refresh bay availability every three seconds while the page is open.

The browser keeps the long ticket ID in session storage so a page refresh can recover the current ticket from the backend. It displays the short ticket number and does not log ticket IDs or send them to analytics.

## Current backend integration

The frontend now uses the backend operations required for the parking journey:

- Secure ticket-status reads by long ticket ID.
- Server-side charge calculation.
- M-Pesa payment initiation through PayHero.
- Callback and polling-based payment confirmation.
- Free-exit settlement and payment receipt data.

The frontend still depends on the configured Supabase project, deployed Edge Functions, PayHero secrets, and gateway/sensor events.

## Commands

```sh
npm run dev       # local development server
npm run typecheck # TypeScript validation
npm run build     # production build
npm run preview   # preview the production build
npm audit --omit=dev --audit-level=high
```

The frontend has no local simulator or simulated payment/sensor path. Test data and sensor transitions must come from the configured Supabase project and gateway.
