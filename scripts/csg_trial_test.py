#!/usr/bin/env python3
"""Trial check of the CSG Actuarial FEX, Underwriting and Schemata APIs.

Runs the three checks that decide whether the data is good enough to buy:
  1. Match test     - quote a 61-year-old in Texas for $15,000 and list plans.
  2. Questions test - find "diabetes" and list its follow-up questions.
  3. Reasons test   - quote again with diabetes declared and show why plans
                      become ineligible.

The API key is read from the environment so it never lands in a file or chat:

    export CSG_API_KEY='...'          # the test key from CSG
    export CSG_PORTAL='csg_individual' # confirm the right value with CSG
    python3 scripts/csg_trial_test.py

Standard library only. Raw responses are saved next to this script in
csg_trial_output/ so they can be compared with Integrity's results.
"""
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

AUTH_URL = os.environ.get("CSG_AUTH_URL", "https://api.csgactuarial.com/v2/auth")
API_URL = os.environ.get("CSG_API_URL", "https://csgapis.io")
OUT_DIR = Path(__file__).resolve().parent / "csg_trial_output"

# The test client from the Integrity screenshots.
CLIENT = {
    "us_state": "TX",
    "dob": "1965-08-15",
    "gender": "M",
    "tobacco": False,
    "desired_face_value": 15000 * 100,  # the API takes pennies
    "coverage_types": ["LEVEL", "GRADED_MODIFIED", "GUARANTEED"],
}


def call(method, url, token=None, body=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url, data=data, method=method)
    req.add_header("Accept", "application/json")
    if data is not None:
        req.add_header("Content-Type", "application/json")
    if token:
        req.add_header("Authorization", f"Bearer {token}")
    try:
        with urllib.request.urlopen(req, timeout=60) as resp:
            return resp.status, json.loads(resp.read() or b"null")
    except urllib.error.HTTPError as err:
        text = err.read().decode(errors="replace")
        try:
            return err.code, json.loads(text)
        except ValueError:
            return err.code, text


def save(name, payload):
    OUT_DIR.mkdir(exist_ok=True)
    (OUT_DIR / f"{name}.json").write_text(json.dumps(payload, indent=2))


def login():
    key = os.environ.get("CSG_API_KEY")
    if not key:
        sys.exit("Set CSG_API_KEY first (see the top of this file).")
    portal = os.environ.get("CSG_PORTAL", "csg_individual")
    status, body = call("POST", f"{AUTH_URL}/login", body={"api_key": key, "portal": portal})
    if status != 200 or not isinstance(body, dict) or "access" not in body:
        sys.exit(f"Login failed ({status}): {body}\nCheck the key and the CSG_PORTAL value.")
    print(f"Login OK (portal={portal}). The access token lasts 5 minutes.")
    return body["access"]


def monthly(rate):
    for modal in rate.get("modal_rates") or []:
        if modal.get("type") == "month":
            return modal.get("rate")
    return None


def show_rates(label, result):
    if not isinstance(result, dict):
        print(f"  Unexpected response: {result}")
        return
    for group in ("eligible", "ineligible", "unknown", "alternative"):
        print(f"  {group}: {len(result.get(group) or [])} plans")
    eligible = sorted(result.get("eligible") or [], key=lambda r: monthly(r) or 10**12)
    print(f"  Cheapest eligible plans ({label}):")
    for rate in eligible[:25]:
        price = monthly(rate)
        price_text = f"${price / 100:,.2f}/mo" if price is not None else "no monthly rate"
        print(f"    {price_text:>14}  carrier {rate.get('carrier_id')}  "
              f"{rate.get('name')}  [{rate.get('coverage_type')}]")


def main():
    token = login()

    print("\n1. Match test: rates with no health conditions")
    status, base = call("POST", f"{API_URL}/fex/rates", token, CLIENT)
    save("1_rates_no_conditions", base)
    print(f"  HTTP {status}")
    show_rates("compare with Integrity", base)

    print("\n   Carriers in the data:")
    status, carriers = call("GET", f"{API_URL}/fex/carriers", token)
    save("1_carriers", carriers)
    items = carriers.get("items", carriers) if isinstance(carriers, dict) else carriers
    if isinstance(items, list):
        for carrier in items:
            print(f"    {carrier.get('id')}: {carrier.get('company')}")
    else:
        print(f"    HTTP {status}: {carriers}")

    print("\n2. Questions test: follow-up questions for diabetes")
    status, cats = call("POST", f"{API_URL}/underwriting/categories", token,
                        {"search_term": "diabetes", "type": "HEALTH"})
    save("2_categories_diabetes", cats)
    cat_list = cats.get("category_list") if isinstance(cats, dict) else None
    if not cat_list:
        sys.exit(f"  No categories returned (HTTP {status}): {cats}")
    for cat in cat_list[:10]:
        print(f"    category {cat.get('id')}: {cat.get('name')}")
    category_id = cat_list[0]["id"]

    query = urllib.parse.urlencode({"category_id": category_id, "size": 100})
    status, questions = call("GET", f"{API_URL}/schemata/questions?{query}", token)
    save("2_questions_diabetes", questions)
    q_items = questions.get("items") if isinstance(questions, dict) else None
    print(f"  HTTP {status}; questions for category {category_id}:")
    for q in q_items or []:
        print(f"    question {q.get('id')}: {q.get('display_label')} ({q.get('type')})")
        _, options = call("GET", f"{API_URL}/schemata/questions/{q.get('id')}/options", token)
        opt_items = options.get("items", options) if isinstance(options, dict) else options
        if isinstance(opt_items, list):
            for opt in opt_items:
                label = opt.get("display_label") or opt.get("label") or opt.get("value") if isinstance(opt, dict) else opt
                print(f"        - {label}")

    print("\n3. Reasons test: rates with diabetes declared, no answers given")
    body = dict(CLIENT)
    body["underwriting"] = {
        "user": {"height": 70, "weight": 190, "us_state": CLIENT["us_state"]},
        "conditions": [{"category_id": category_id}],
        "questions": [],
    }
    status, with_dm = call("POST", f"{API_URL}/fex/rates", token, body)
    save("3_rates_with_diabetes", with_dm)
    print(f"  HTTP {status}")
    show_rates("with diabetes", with_dm)
    if isinstance(with_dm, dict):
        print("  Sample reasons for ineligible plans:")
        for rate in (with_dm.get("ineligible") or [])[:10]:
            print(f"    {rate.get('name')}: {json.dumps(rate.get('reason'))}")

    print(f"\nRaw responses saved in {OUT_DIR}")


if __name__ == "__main__":
    main()
