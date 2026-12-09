from __future__ import annotations

import asyncio
import uuid
from collections import defaultdict
from typing import Any

_subscribers: dict[uuid.UUID, set[asyncio.Queue[dict[str, Any]]]] = defaultdict(set)


async def publish(paper_id: uuid.UUID, event: str, data: dict[str, Any]) -> None:
    for queue in tuple(_subscribers.get(paper_id, ())):
        await queue.put({"event": event, "data": data})


def subscribe(paper_id: uuid.UUID) -> asyncio.Queue[dict[str, Any]]:
    queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue()
    _subscribers[paper_id].add(queue)
    return queue


def unsubscribe(paper_id: uuid.UUID, queue: asyncio.Queue[dict[str, Any]]) -> None:
    subscribers = _subscribers.get(paper_id)
    if not subscribers:
        return
    subscribers.discard(queue)
    if not subscribers:
        _subscribers.pop(paper_id, None)
