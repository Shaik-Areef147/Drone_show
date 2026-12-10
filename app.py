"""Tiny Flask server so the show can run on Render / PythonAnywhere / any Python host.
Run locally:  pip install -r requirements.txt && python app.py   ->  http://localhost:5000
"""
import os
from flask import Flask, send_from_directory

app = Flask(__name__, static_folder="public", static_url_path="")


@app.route("/")
def index():
    return send_from_directory(app.static_folder, "index.html")


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.environ.get("PORT", 5000)))
