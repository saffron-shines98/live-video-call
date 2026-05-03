from __future__ import annotations

import json
import secrets
from collections import defaultdict
from pathlib import Path
from typing import Any, DefaultDict, Dict, List, Optional

from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles


BASE_DIR = Path(__file__).resolve().parent.parent

app = FastAPI(title="Suraj_Video_Call")
app.mount("/static", StaticFiles(directory=BASE_DIR / "static"), name="static")


class RoomHub:
    def __init__(self) -> None:
        self.rooms: DefaultDict[str, Dict[str, WebSocket]] = defaultdict(dict)

    async def join(self, room_id: str, peer_id: str, websocket: WebSocket) -> List[str]:
        await websocket.accept()
        existing_peers = list(self.rooms[room_id].keys())
        self.rooms[room_id][peer_id] = websocket
        await self.broadcast(
            room_id,
            {"type": "peer-joined", "peerId": peer_id},
            exclude=peer_id,
        )
        return existing_peers

    async def leave(self, room_id: str, peer_id: str) -> None:
        room = self.rooms.get(room_id)
        if not room:
            return
        room.pop(peer_id, None)
        if room:
            await self.broadcast(room_id, {"type": "peer-left", "peerId": peer_id})
        else:
            self.rooms.pop(room_id, None)

    async def send_to_peer(self, room_id: str, peer_id: str, payload: Dict[str, Any]) -> None:
        websocket = self.rooms.get(room_id, {}).get(peer_id)
        if websocket:
            await websocket.send_text(json.dumps(payload))

    async def broadcast(
        self,
        room_id: str,
        payload: Dict[str, Any],
        exclude: Optional[str] = None,
    ) -> None:
        for peer_id, websocket in list(self.rooms.get(room_id, {}).items()):
            if peer_id != exclude:
                await websocket.send_text(json.dumps(payload))


hub = RoomHub()


@app.get("/")
async def home() -> FileResponse:
    return FileResponse(BASE_DIR / "static" / "index.html")


@app.get("/room/{room_id}")
async def room(room_id: str) -> FileResponse:
    return FileResponse(BASE_DIR / "static" / "index.html")


@app.get("/new-room")
async def new_room() -> dict[str, str]:
    return {"roomId": secrets.token_urlsafe(6)}


@app.websocket("/ws/{room_id}/{peer_id}")
async def websocket_endpoint(websocket: WebSocket, room_id: str, peer_id: str) -> None:
    existing_peers = await hub.join(room_id, peer_id, websocket)
    await websocket.send_text(
        json.dumps({"type": "room-ready", "peerId": peer_id, "peers": existing_peers})
    )

    try:
        while True:
            message = json.loads(await websocket.receive_text())
            target_peer = message.get("target")
            if not target_peer:
                continue

            message["from"] = peer_id
            await hub.send_to_peer(room_id, target_peer, message)
    except WebSocketDisconnect:
        await hub.leave(room_id, peer_id)
