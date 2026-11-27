import httpx

from app.core.errors import ApiError
from app.integrations.supabase import DataClient


async def send_appointment_notice(
    service: DataClient, client: httpx.AsyncClient, patient_id: str, access_token: str | None,
) -> None:
    try:
        patient = await service.find("patients", id=patient_id)
        if not patient:
            return
        devices = await service.rows("patient_push_devices", filters={"user_id": patient["user_id"]})
        if not devices:
            return
        # Keep lock-screen payloads free of appointment and patient information.
        messages = [
            {"to": device["expo_token"], "title": "MediConnect AI", "body": "You have a new update. Open the app to view it.",
             "channelId": "updates", "data": {"screen": "notifications"}}
            for device in devices
        ]
        headers = {"Authorization": f"Bearer {access_token}"} if access_token else {}
        response = await client.post("https://exp.host/--/api/v2/push/send", json=messages, headers=headers)
        if not response.is_success:
            return
        tickets = response.json().get("data", [])
        if isinstance(tickets, list):
            for device, ticket in zip(devices, tickets):
                if isinstance(ticket, dict) and (ticket.get("details") or {}).get("error") == "DeviceNotRegistered":
                    await service.send("DELETE", "patient_push_devices",
                        params={"id": f'eq.{device["id"]}', "user_id": f'eq.{patient["user_id"]}'})
    except (ApiError, httpx.HTTPError, ValueError, AttributeError):
        # The in-app notification is persisted by PostgreSQL.
        return
