
import requests
import json

API_KEY = "A59BF8C94317189B7255FC55BC6AA865"
API_KEY="751CFA9185B1A52B36F5CF6D61CF4464"

url = "https://api.actransit.org/transit/routes/Current"

params = {
    "token": API_KEY
}

try:
    response = requests.get(url, params=params, timeout=20)

    print("Status Code:", response.status_code)

    if response.status_code == 200:
        print("\nAPI CONNECTION SUCCESSFUL!")

        data = response.json()
        print(json.dumps(data, indent=4)[:5000])

    else:
        print("\nAPI REQUEST FAILED")
        print(response.text[:2000])

except requests.exceptions.RequestException as e:
    print("Connection Error:", e)
