# The Kandela Group - Investor Portal

This repository contains the full stack for The Kandela Group's custom Investor Portal and Admin Dashboard.

## 🏗️ Architecture & Tech Stack
- **Frontend Framework:** React 18 with TypeScript, built using Vite.
- **Styling:** Tailwind CSS for responsive, modern UI design.
- **Hosting:** Vercel (Frontend).
- **Backend/Database:** Google Firebase (Firestore, Firebase Storage, Firebase Auth).
- **Cloud Functions:** Node.js (TypeScript) deployed to Firebase for secure backend operations.
- **Email Delivery:** Resend SMTP routed via the Firebase "Trigger Email from Firestore" Extension.

## 🔐 Authentication & Roles
- **Firebase Auth:** Handles user authentication.
- **Role-Based Access Control (RBAC):** Users are assigned roles (`admin` or `investor`) inside their Firestore `users/{uid}` document.
- **Security Rules:** Firestore and Storage rules strictly enforce that investors can only read/write their own files, while admins have global read/write access.

## ✨ Core Features

### 1. Admin Dashboard (`/admin`)
- **Directory Management:** View, add, edit, and delete investor profiles. Adding an investor automatically provisions their Firebase Auth account and sends a branded welcome email with a temporary password.
- **Document Management:** Upload PDFs and other documents directly to specific investors.
- **Announcements:** Broadcast system-wide announcements to all active investors, automatically dispatching branded email notifications.
- **Activity Monitoring:** Review secure file drops from investors.

### 2. Investor Portal (`/dashboard`)
- **Document Vault:** Securely view and download personalized investment documents, tax documents, and legal forms.
- **Secure File Drop:** Upload sensitive documents directly to the Kandela administration team with optional notes.
- **Announcements:** Read platform-wide updates and news.
- **Profile Management:** Update personal information, mailing address (powered by Google Maps Autocomplete), contact details, and trigger secure password resets.

### 3. Automated Branded Communications
All automated emails are routed through a Firestore `mail` collection and dispatched via Resend to ensure high deliverability and consistent branding (dark navy headers, teal accents).
- **Welcome Emails:** Sent when an admin creates a new investor.
- **New Document Alerts:** Sent when an admin uploads a file to an investor's folder.
- **Announcements:** Broadcasted to all users.
- **Password Resets:** Sent via a dedicated Cloud Function (`sendPasswordResetEmailBranded`) to bypass Firebase's uneditable default templates, providing a seamless branded experience.

## 📂 Directory Structure
- `/src/components`: Reusable UI components and major dashboard views (Admin, Investor).
- `/src/pages`: Top-level route pages (Login, Dashboard).
- `/src/lib`: Core utilities (Firebase initialization, email templates).
- `/functions`: Firebase Cloud Functions backend (Node.js/TypeScript).

## 🚀 Development Setup
1. Clone the repository.
2. Run `npm install` in the root directory.
3. Run `npm install` in the `/functions` directory.
4. Ensure `.env.local` contains `VITE_GOOGLE_MAPS_API_KEY`.
5. Run `npm run dev` to start the Vite development server.

## Contact form

The public "Get in Touch" form and the investor "Contact Us" form both post to `/api/contact`. That Vercel function is what calls EmailJS, and only after the submission passes a hidden honeypot, a 3-second minimum, a gibberish check, and Cloudflare Turnstile when the keys below are set. Until the keys exist, the form still sends and the other checks stay on.

Copy `.env.example` for the variable names. The plain-English setup steps:

1. In the [Cloudflare dashboard](https://dash.cloudflare.com/), open Turnstile and add a widget. Choose **Managed**. Add the hostnames the site is served on, including `home-site-psi.vercel.app`, the production domain, and `localhost`. Copy the site key and the secret key.
2. In the [EmailJS security page](https://dashboard.emailjs.com/admin/account/security), copy the private key. Do not turn on strict mode yet.
3. In the Vercel project for this site, open Settings → Environment Variables and add:
   - `VITE_TURNSTILE_SITE_KEY` — the Turnstile site key. This one is public and is baked into the site at build time.
   - `TURNSTILE_SECRET_KEY` — the Turnstile secret. Server only. Do not prefix it with `VITE_`.
   - `EMAILJS_PRIVATE_KEY` — the EmailJS private key. Server only.
   - The function already reads the existing `VITE_EMAILJS_SERVICE_ID`, `VITE_EMAILJS_TEMPLATE_ID`, and `VITE_EMAILJS_PUBLIC_KEY`. You can leave those as they are.
4. On that same EmailJS security page, enable **Allow EmailJS API for non-browser applications**. The function calls EmailJS from Vercel, and EmailJS rejects that call until this is on. Then redeploy this project so the new `VITE_` value is included in the build.
5. Send yourself a real message from the live form and confirm it arrives at `newdeals@thekandelagroup.com`.
6. After that test works, enable **Use Private Key** (strict mode) on the EmailJS security page. Requests that only have the public key — including the key already visible in older copies of the site — then stop working. Also set the origin whitelist to this site's domains if the plan includes it, and keep EmailJS's IP rate limit on. The whitelist blocks other websites; the private key is what stops a script from calling EmailJS directly.

If a real submission fails with a message that it could not be sent, the usual cause is step 4: non-browser API access is still off, or the private key is required and `EMAILJS_PRIVATE_KEY` is missing. Redeploy after any change to a `VITE_` variable.
