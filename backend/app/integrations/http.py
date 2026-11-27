from typing import Any

import httpx

from app.core.errors import bad_upstream, unavailable


async def request(client: httpx.AsyncClient, method: str, url: str, **kwargs: Any) -> httpx.Response:
    try:
        return await client.request(method, url, **kwargs)
    except httpx.RequestError:
        raise unavailable() from None


def response_json(response: httpx.Response) -> Any:
    try:
        return response.json()
    except ValueError:
        raise bad_upstream() from None
