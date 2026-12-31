# PS5SaveCloud

Web-based PlayStation 5 (Jailbroken) Save Manager with **PS4 & PS5** save scanning, decryption/re-encryption, cross-account resign/restore, **NAS (SMB/WebDAV)** backup, **Google Drive / OneDrive** OAuth2 sync, and **PSN-style Auto-Sync**.

## Features
- **Dual-Pane Sync UI**: PS5 Console Saves (left) vs NAS / Cloud Backups (right), grouped by game and save slot type (`MANUAL SAVE`, `AUTOSAVE`, `USER / SETTINGS`).
- **PS5 & PS4 Support**: Scans both `/user/home/<uid>/savedata_prospero` (PS5) and `/user/home/<uid>/savedata` (PS4) with automatic Title ID resolution and user profile avatars.
- **Standalone PS5 Agent**: Includes `ps5-agent/` (`Dockerfile` + `ps5-payload-sdk`) to compile `ps5savecloud-agent.elf` (default port `8089`).
- **NAS & Cloud Backup**:
  - **NAS**: SMB & WebDAV with Test Connection, folder browser, and separate PS5/PS4 target folders.
  - **Cloud**: Google Drive & OneDrive OAuth2 login, folder browser, and separate PS5/PS4 folders.
- **Cross-Account Restore & Resign**: Restore decrypted or encrypted saves to the same or another PS5 account.
- **Auto-Sync**: Background watcher that periodically checks for modified saves on PS5 and uploads them to configured default stores.

## Quick Start

### 1. Run PS5SaveCloud (Development)
```bash
npm install && npm --prefix server install && npm --prefix web install
npm run dev
```
Open `http://localhost:5173`.

### 2. Build PS5 Agent ELF (Docker)
```powershell
.\ps5-agent\build.ps1
```
Output: `ps5-agent/dist/ps5savecloud-agent.elf`

### 3. Docker Deployment (NAS / Home Server)
```bash
docker compose up -d --build
```
