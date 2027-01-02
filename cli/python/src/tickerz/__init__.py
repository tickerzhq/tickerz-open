"""Tickerz for Python: the client for every route in https://tickerz.com/openapi.json, and the tickerz command.
Standard library only, no key."""

__version__ = "0.9.0"

from .answer import ANSWER_KEYS_URL, AnswerCheck, AnswerCheckError, SignedAnswer, check_answer  # noqa: E402
from .client import API_VERSION, OPERATIONS  # noqa: E402
from .receipt import check_receipt, confirm_receipt  # noqa: E402
from .sdk import DEFAULT_BASE_URL, PaymentRequiredError, Tickerz, TickerzError  # noqa: E402

__all__ = ["Tickerz", "TickerzError", "PaymentRequiredError", "SignedAnswer", "AnswerCheck", "AnswerCheckError", "check_answer", "check_receipt", "confirm_receipt", "ANSWER_KEYS_URL", "OPERATIONS", "API_VERSION", "DEFAULT_BASE_URL", "__version__"]
