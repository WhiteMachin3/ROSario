"""Release socket and Redis resources, including on client disconnect."""
import asyncio
import logging

logger = logging.getLogger(__name__)


async def stop_receiver(task):
    if not task.done():
        task.cancel()
    await asyncio.gather(task, return_exceptions=True)


async def close_subscription(pubsub, channel):
    try:
        await pubsub.unsubscribe(channel)
    except Exception as exc:
        logger.debug("Unsubscribe failed for %s: %s", channel, exc)
    try:
        await pubsub.aclose()
    except Exception as exc:
        logger.debug("Pubsub close failed for %s: %s", channel, exc)
