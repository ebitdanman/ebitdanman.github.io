"""Minimal GHIN client using only the Python standard library.

Every line that touches credentials lives in this file. Nothing here logs the
password, the login payload, or the bearer token.
"""

import json
import urllib.error
import urllib.parse
import urllib.request

LOGIN_URL = "https://api2.ghin.com/api/v1/golfer_login.json"
GOLFER_SEARCH_URL = "https://api.ghin.com/api/v1/golfers/search.json"
SCORES_SEARCH_URL = "https://api.ghin.com/api/v1/scores/search.json"

PER_PAGE = 100
MAX_PAGES = 200  # safety stop for pagination
TIMEOUT = 30


class GhinError(Exception):
    """Raised for any GHIN failure. Message never contains secrets."""

    def __init__(self, endpoint, status, detail=""):
        self.endpoint = endpoint
        self.status = status
        msg = f"GHIN {endpoint} failed (status: {status})"
        if detail:
            msg += f" - {detail}"
        super().__init__(msg)


def _request(endpoint, url, method="GET", token=None, body=None):
    headers = {"Accept": "application/json", "User-Agent": "ghin-personal-sync/1.0"}
    data = None
    if body is not None:
        headers["Content-Type"] = "application/json"
        data = json.dumps(body).encode("utf-8")
    if token:
        headers["Authorization"] = f"Bearer {token}"

    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT) as resp:
            raw = resp.read()
    except urllib.error.HTTPError as e:
        # Deliberately do not include the response body: it may echo input.
        raise GhinError(endpoint, e.code) from None
    except urllib.error.URLError as e:
        raise GhinError(endpoint, "network", str(e.reason)) from None

    try:
        return json.loads(raw)
    except ValueError:
        raise GhinError(endpoint, "unexpected", "response was not JSON") from None


class GhinClient:
    def __init__(self, ghin_number, password):
        self.ghin_number = str(ghin_number).strip()
        self._password = password
        self._token = None

    def login(self):
        payload = {
            "user": {
                "email_or_ghin": self.ghin_number,
                "password": self._password,
                "remember_me": "true",
            },
            "token": "123",
        }
        data = _request("login", LOGIN_URL, method="POST", body=payload)
        token = (data.get("golfer_user") or {}).get("golfer_user_token") if isinstance(data, dict) else None
        if not token:
            raise GhinError("login", "unexpected", "no golfer_user_token in response")
        self._token = token

    def _get(self, endpoint, base_url, params):
        if not self._token:
            raise GhinError(endpoint, "not-logged-in")
        url = f"{base_url}?{urllib.parse.urlencode(params)}"
        data = _request(endpoint, url, token=self._token)
        if not isinstance(data, dict):
            raise GhinError(endpoint, "unexpected", "top-level JSON is not an object")
        return data

    def golfer_profile(self):
        """Return the golfer dict for this GHIN number."""
        data = self._get("golfer_search", GOLFER_SEARCH_URL, {
            "per_page": PER_PAGE,
            "page": 1,
            "golfer_id": self.ghin_number,
            "sorting_criteria": "id",
            "order": "ASC",
            "status": "Active",
        })
        golfers = data.get("golfers")
        if not isinstance(golfers, list) or not golfers:
            raise GhinError("golfer_search", "unexpected", "no 'golfers' list in response")
        return golfers[0]

    def scores(self, from_date, to_date):
        """Return all score dicts played between from_date and to_date (YYYY-MM-DD)."""
        out = []
        for page in range(1, MAX_PAGES + 1):
            data = self._get("scores_search", SCORES_SEARCH_URL, {
                "per_page": PER_PAGE,
                "page": page,
                "golfer_id": self.ghin_number,
                "from_date_played": from_date,
                "to_date_played": to_date,
            })
            batch = data.get("scores", data.get("Scores"))
            if not isinstance(batch, list):
                shape = {k: type(v).__name__ for k, v in data.items()}
                raise GhinError("scores_search", "unexpected", f"no 'scores' list in response; top-level fields: {shape}")
            out.extend(batch)
            if len(batch) < PER_PAGE:
                return out
        raise GhinError("scores_search", "unexpected", f"more than {MAX_PAGES} pages")
