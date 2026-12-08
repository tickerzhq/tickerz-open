"""Tickerz for Python: the client for every route in https://tickerz.com/openapi.json, and the tickerz command.
Standard library only, no key."""

__version__ = "0.2.0"

from .client import API_VERSION, OPERATIONS  # noqa: E402
from .sdk import DEFAULT_BASE_URL, PaymentRequiredError, Tickerz, TickerzError  # noqa: E402

__all__ = ["Tickerz", "TickerzError", "PaymentRequiredError", "OPERATIONS", "API_VERSION", "DEFAULT_BASE_URL", "__version__"]
