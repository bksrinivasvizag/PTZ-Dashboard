# PTZ Dashboard

A Windows and Mac app that shows and controls Canon CR-N PTZ cameras, grouped by hall.

## Install

Download it from the [Releases page](https://github.com/bksrinivasvizag/PTZ-Dashboard/releases/latest).

- **Windows:** run `PTZ-Dashboard-Setup-….exe`. The app is not signed, so Windows may show "Windows protected your PC". Choose **More info**, then **Run anyway**. If Windows Firewall asks, choose **Allow**, so the app can find cameras by itself.
- **Mac (macOS 13 or newer):** open the `.dmg` and drag PTZ Dashboard to Applications. Use `…-arm64.dmg` for Apple chips (M1 and later) and `…-x64.dmg` for Intel. The app is not signed by a registered developer, so the Mac may block it the first time. Go to System Settings > Privacy & Security and choose **Open Anyway**. When it asks to let PTZ Dashboard find devices on local networks, choose **Allow**. If every camera shows "Camera not answering", check that PTZ Dashboard is turned on in System Settings > Privacy & Security > Local Network. If you saved a camera login with a version before 0.3.2, the Mac asks for its password one last time. Enter it and choose **Always Allow**.

The computer must be on the same network as the cameras, or be able to reach them.

## Updates

From version 0.6.0 on, the app updates itself. It looks for a new version when it opens and every 4 hours, and downloads it in the background. It is installed when you close the app. The app never closes by itself.

- The version number is at the top of the side panel, beside "PTZ Dashboard". Click it to turn automatic updates off or on, or to choose **Check now**. The **Help** menu has the same.
- When a new version is ready, **Update** appears beside **Scan** in the side panel. It lets you restart at once.
- On a Mac, the app must be in Applications, and the user who installed it must be the one who uses it. Otherwise **Update** opens the download page.

## Use

1. **New cameras:** the app scans the network when it opens and every 10 minutes. **Scan for new cameras** does it at once. Cameras that are not in your list appear at the bottom left, with the name set in the camera. Drag one onto a hall, or onto **New hall**. A click opens it as a form instead.
   **Add camera** adds one by its IP address, for example when it is on another network, which a scan does not reach.
2. **Hall view:** click a hall to see its cameras. The buttons under each picture recall that camera's first presets.
3. **One camera:** click a picture. It is shown large, with the same controls below it as in **With controls**.
4. **With controls:** choose this at the top of a hall or All cameras. All pictures stay on screen, and the controls below belong to the picture you click. **Choose cameras** sets which cameras are shown, also from other halls. **Layout** sets how they are arranged: the largest pictures that fit (Automatic), one, two or three rows, or the camera you control large with the others beside it. Each hall keeps its own choice.
5. **Settings:** the line under the pictures shows focus, iris, shutter, gain, white balance, tint and black level. Click one to open all its options in the place of the presets. A second click, **✕** or Escape closes them. A setting that the camera does not have is not shown.
6. **Movement**, on the right: hold an arrow, or − and + for the zoom, and let go to stop. **Move speed** and **Zoom speed** are separate. The gear at the end of each line changes what Slow, Medium, Fast and Very fast mean, for all cameras. **Reset** brings back the usual values: 3, 6, 20 and 50 degrees per second for movement, and 13, 38 and 79% of the camera's fastest zoom. The zoom slider does not use the zoom speed.
7. **Presets**, on the left: click one to go there. With many presets, the list scrolls. **Right-click** one to save to it, here or under a picture in the hall view. **Save this position** makes a new one. A window then asks what to save: position and zoom, focus, exposure, white balance, color and sharpness, stabilizer. Using the preset later changes only what was saved in it.
8. **Sizes:** drag the bar beside the side panel to make it narrower or wider. The arrow in the middle of that bar, or Ctrl+B (⌘B on a Mac), hides the panel and brings it back. Drag the bar between the pictures and the controls up for larger controls, or down for larger pictures. A double-click on a bar brings back the usual size. The **⇄** button between Presets and Movement swaps their sides. **A+** and **A−** above and below it make the text of the controls larger or smaller, without changing the pictures or the buttons. The app remembers both.
9. **All settings:** Canon's own page for that camera, inside the app.
10. **Edit camera:** on a camera's own screen, change its name, address, hall or login, or remove it. **Edit list** does the same for halls and cameras, and changes their order.
11. **Backup, or everything on another computer:** **Edit list**, then **Back up**. This saves one file with all halls, cameras, their user names and passwords, and how the app is set up (speeds, layouts, sizes). You choose a password for the file. On the other computer, install the app and choose **Restore a backup** on the first screen, or **Edit list**, then **Restore**. Both are also in the **File** menu. To give someone the list without the logins, use File > Save camera list without logins; it is opened with **Restore** too.
12. **Phone control:** see and control the cameras from a phone, a tablet or another computer, in its web browser. Choose **Phone control** in the side panel, switch on **Allow phones and other computers**, and scan the code with the phone's camera. For a computer, use **Copy link**. The phone needs no app, but it must be on the same network as this computer, and PTZ Dashboard must be open.
    - Tap a small picture to control that camera. **Movement**, **Presets** and **Settings** work as on the computer, with the same speeds. **All pictures** shows every camera of the hall with its first presets.
    - Hold a preset with your finger (on a computer: right-click it) to save the present position in it.
    - Turn the phone sideways for the picture on the left and the controls on the right.
    - On an iPhone or Android phone, **Add to Home Screen** in the browser's menu makes it open like an app.
    - If this computer is on more than one network, choose under **Network** the one that the phone uses. A phone or computer elsewhere can use it through a private network such as ZeroTier.

## Good to know

- Every screen fits its pictures and all its controls into the window, and makes them smaller when there is less space. Only a long list of presets scrolls, and Canon's own page under **All settings**. The smallest window is 780 x 520; with a narrow or hidden side panel the text stays larger there. The window opens where you left it, at the same size.
- A backup is encrypted. Without its password nobody can open it, and the password can't be recovered. Restoring replaces the halls and cameras on that computer. Presets and picture settings are stored in the cameras themselves, so they are not in the backup and don't change.
- Speeds, sizes and layouts are kept on each computer. They are in a backup, but not in a camera list without logins.
- A camera that can't move as fast as the chosen speed moves at its own maximum.
- Tint is not used while white balance is Manual, because the camera does not take it then.
- Iris, shutter and gain work only in the camera's manual exposure mode. Changing one of them to manual switches the camera to that mode.
- "Save this position" always uses an empty preset slot on the camera. An existing preset is replaced only when you right-click it, or choose it in the window, and press **Save**. What is not ticked is then removed from that preset. The window starts with what the preset holds now, so a preset with only colors stays that way and never moves the camera.
- Saving a position to an existing preset keeps its combined recall speed. Separate pan, tilt and zoom speeds, if they were set on Canon's page, go back to the maximum.
- If a stop does not reach the camera, it is sent again until the camera takes it.
- A moving camera is stopped when you let go, open another camera, switch to another window or close the app. If the app freezes, it is stopped within about 1.5 seconds.
- Camera passwords are stored encrypted on the computer. On a Mac, the key is in the app's own folder (`logins.key`), and only that user account can read it. So the Mac does not ask for its password, but anyone who can use that account could get to the camera logins.
- Phone control is off until you switch it on, and then stays on when the app is opened again. Whoever has the code can move the cameras, use and save presets, and change picture settings. They can't add, change or remove cameras, and are never told a camera's address or login. **New code** shuts out everyone who has the old one.
- The page is not encrypted (the browser may say "Not secure"), because it is a direct connection inside your own network. Use it on networks you trust, and don't open it to the internet.
- If a phone loses its connection while it moves a camera, the camera is stopped within about 1.5 seconds. For phones the pictures are smaller, and when the connection is slow there are fewer of them, so they don't fall behind.
- If the phone can't open the page: check that it is on the same network, not on mobile data or a guest network. On Windows, check that the firewall allows PTZ Dashboard.
- A scan only asks each camera for its model and name. It never moves or changes a camera.

## Build

Needs Node.js 22 or newer.

```
npm install
npm test               # camera connection and camera list
npm run test:app       # opens the app and uses it with simulated cameras
npm start              # run without installing
npm run build:win      # on Windows
npm run build:mac      # on a Mac
```

**Making a release:** change the version in `package.json` (`npm version 0.6.1 --no-git-tag-version`), write what is new in `release-notes.md`, commit, and push a tag with the same number (`git tag v0.6.1`, then `git push origin main v0.6.1`). GitHub then tests and builds the app for Windows and Mac, tries a real update from an old version, and publishes the release. If a check fails, nothing is published. Every installed app finds the new version within 4 hours.

`npm run fake-cameras` starts four simulated cameras for trying the app without a real one.

| File | What it does |
|---|---|
| `src/camera.js` | Canon commands, status and login |
| `src/store.js` | Hall and camera list |
| `src/backup.js` | Locks and opens a backup with a password |
| `src/own-key.js` | Encrypts camera logins on a Mac |
| `src/discover.js` | Finds cameras on the network |
| `src/updates.js` | Finds, downloads and installs new versions |
| `src/remote.js` | Phone control: serves the page, checks the code, takes commands |
| `src/pictures.js` | Live pictures for phones: each camera opened once, in smaller sizes |
| `src/main.js` | App window, safety stop, Canon's page |
| `src/renderer/` | The screens. `parts.js` is shared with the phone page |
| `src/phone/` | The phone page |
| `test/*-check.js`, `test/*-fit.js` | Use the real app with simulated cameras. Each can run alone. Those for the phone page need Edge or Chrome |
| `test/update-check.js` | A real update. It replaces the installed app, so it only runs on GitHub |
| `.github/workflows/release.yml` | Tests, builds and publishes a release on GitHub |
| `build/mac-id.js` | Gives the Mac app its own ID, so macOS remembers its network permission |
