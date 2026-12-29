# Android app

A small app for Android shows the pages of your own EasySend server and takes care of the upload itself, so it goes on while you use other apps or the screen is off.

You need:

- **Android 10 or later**, with **Android System WebView** (or Chrome) up to date from the Play Store: it is what shows the pages.
- A server reached over **HTTPS** with a valid certificate. The app does not connect over plain HTTP.
- **EasySend 0.9.0 or later** on the server, for background upload and the Share menu. See [Older servers](#older-servers).

## Install

1. On the phone, open the [release page](https://github.com/ivanerricis/easysend/releases/latest) and download `easysend-X.Y.Z.apk`.
2. Open the downloaded file. The first time, Android asks you to allow your browser to install apps: allow it, then confirm the installation.

The file `easysend-X.Y.Z.apk.sha256`, next to the APK, holds its checksum if you want to verify the download.

## First start

Type the address of your server, the same you use in the browser (for example `send.example.com`), tap **Connect**, then sign in as usual.

## Sending files

Choose the files or a folder on **Send files** and create the link. The upload runs in the background with a notification that shows its progress; on Android 13 or later the app asks to show notifications at the first upload, and uploads even if you say no. Without a network it waits and then carries on. If Android stops the app, the upload starts again on its own. After a restart of the phone, or if you force the app to stop, open it again: the upload goes on from where it was. Files that came from the Share menu must then be picked once more, because Android withdraws the permission to read them.

This also goes for whoever opens the link of a [file request](./receiving-files) in the app: the upload goes on in the background, but it has to end within 12 hours. The app does one upload at a time.

## Opening links in the app

The links of the server open in the browser. At the bottom of the download, file request and login pages there is **Open in the EasySend app**: tap it to go on in the app. It only works with the links of the server the app is connected to. Android does not allow doing it automatically, because everyone has their own server.

## Share menu

In any app (gallery, files, recorder) select the files, tap **Share** and choose **EasySend**: **Send files** opens with the files already listed. If you are not signed in, sign in first.

You may also have EasySend [installed from Chrome](./sending-files#from-the-android-share-menu). That is the web app, a different thing: it needs its page open while it uploads, and the Share menu then shows two entries named EasySend. Keep only one of the two.

## Fingerprint

Both need the server and the app at version 0.11.0 or later, and a screen lock on the phone.

**Signing in.** After the first sign in with your password, open **More → Profile → Passkeys** and add one. From then on "Sign in with a passkey" only asks for your fingerprint, face or phone PIN (on Android 10 fingerprint or face only). The server can be private, but it needs a domain name (not an IP address), and the app must be connected to its public address. The passkey:

- stays in the app on that phone: it is not shared with the browser or with other phones, which need their own;
- is kept when you sign out, and deleted when you uninstall the app or change server. Remove it from your profile then, and add a new one;
- can be cancelled by Android when you add a new fingerprint or remove the screen lock: sign in with the password and add it again.

**App lock.** Turn on **More → Profile → App lock** to be asked for fingerprint, face or phone PIN when you open the app, or come back to it after a minute. Uploads in progress go on, and the page is hidden in the recent apps. On Android 12 and earlier you cannot take screenshots of the app while the lock is on. Without a screen lock on the phone the app opens normally.

## Change server

Any of these:

- **More → Change server**;
- **Change server** on the sign in page;
- a long press on the app icon, then **Change server**.

The app asks for confirmation if an upload is in progress, because it is stopped and forgotten. You have to sign in again on the new server.

## Updates

The app does not update by itself. When a new one is out, and once the server is updated, a notice in **Send** and an entry in **More** open the release page. Download the new APK from the release page and install it over the old one: your address and session stay.

## Older servers

With a server older than 0.9.0 the app works as a browser would: you can upload, but the page has to stay open. EasySend still appears in the Share menu, but the files do not arrive: choose them on **Send files**. The **Change server** buttons inside the pages are missing too: use the long press on the icon.

## What is not there

No Play Store, no iOS app, no automatic update.
