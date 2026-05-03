# SurajVideoCall

A tiny local video-call project built with Python, FastAPI, WebSockets, and browser WebRTC.

Python runs the room/signaling server. Your phone or laptop browser handles the camera, mic, and peer-to-peer video stream.

## Run Locally

Install Python 3.10 or newer first. On Windows, the command may be `py -3` instead of `python`.

```powershell
py -3 -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
python -m uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
```

Then open:

```text
http://localhost:8000
```

To join from your phone, keep phone and laptop on the same Wi-Fi, find your laptop IP, then open:

```text
http://YOUR-LAPTOP-IP:8000
```

Example:

```text
http://192.168.1.25:8000
```

## Notes

- Camera and mic work reliably on `localhost`.
- Mobile browsers may require HTTPS for camera/mic when using a LAN IP. If that happens, use a tunnel such as ngrok or Cloudflare Tunnel, or add local HTTPS later.
- This first version is best for two people in one room.
