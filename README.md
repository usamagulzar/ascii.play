# ASCII.PLAY

Real-time ASCII video in the browser. Turn a video file, your webcam or a live peer-to-peer call into text, then save a frame, a GIF or a video.

**Live:** https://usamagulzar.github.io/ascii.play/

## Features

- **Sources:** upload a video (drag it anywhere on the page), use your webcam, or start a peer-to-peer video call.
- **Style:** Dense, Classic, Blocks, Minimal, custom characters or a repeating word; full colour, green, amber, cyan or white; standard or edge-outline filter.
- **Capture:** PNG frame, animated GIF, or MP4/WebM video (with audio where the browser allows it).
- **Private:** video is processed locally. Calls flow directly between the two browsers.
- **No build step:** plain HTML, CSS and JavaScript. No external fonts or trackers. PeerJS is the only third-party script and loads only when you open the call dialog.

Keyboard: `Space` play/pause, `S` save frame, `Esc` close dialogs.

## Run locally

Camera access needs `localhost` or HTTPS, so serve the folder instead of opening the file directly:

```
python3 -m http.server 8000
```

Then open http://localhost:8000.

## Notes

- Calls use PeerJS's free signalling server and public STUN. Strict networks that need a TURN relay may not connect.
- GIFs are capped at 300 frames, 720 px wide and 20 fps to keep memory use sensible. Use video recording for anything longer.
- Built for fun over a summer break as a BSCS student, so treat it as a hobby project.

## Credits

- [PeerJS](https://peerjs.com) (MIT) for call signalling.
- [jsgif](https://github.com/antimatter15/jsgif) by antimatter15 and [gif.js](https://github.com/jnordberg/gif.js) by jnordberg (both MIT) inspired the GIF encoder.
