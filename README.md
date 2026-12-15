# Web Gnirehtet & Scrcpy for GitHub Codespaces

Reverse-tether your GitHub Codespace's internet connection AND mirror/control your Android screen directly inside Chrome/Edge using WebUSB—with zero local ADB installation required.

[![Open in GitHub Codespaces](https://github.com/codespaces/badge.svg)](https://codespaces.new)

## How to Import into GitHub
1. Create a new empty repository on [GitHub](https://github.com/new) (leave **Add a README** unchecked).
2. Click **uploading an existing file** on your new repository's setup page.
3. Extract this zip archive and drag all files and folders (`.devcontainer`, `public`, `src`, `.gitignore`, `package.json`, `README.md`, `server.js`) into the upload box, then click **Commit changes**.
4. Click **Code** $ightarrow$ **Codespaces** $ightarrow$ **Create codespace on main**.

## Usage
1. Once the Codespace finishes building, port `3000` will automatically start and open in your browser.
2. On your local computer, make sure no background ADB server is locking the USB interface (run `adb kill-server` if you have ADB installed locally).
3. Plug in your Android phone with **USB Debugging** enabled.
4. Click **1. + Add Phone** and approve the RSA prompt on your phone.
5. Click **2. Start Tethering** to share your Codespace's internet, and **3. Start Scrcpy** to mirror and control your screen.
