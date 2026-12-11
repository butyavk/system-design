# Consistent hashing lab

Compare key movement when a node joins or leaves a modulo-sharded cluster
and a hash ring. Then compare the distribution of keys and client requests.

Run ./run.sh with Python 3.11 or newer, or docker compose up --build.
Open [the panel](http://localhost:8199) and choose **Guided walkthrough**.
Press Ctrl+C to stop. Use docker compose down --rmi local to clean up a Docker run.

All runs use the same 10,000 deterministic key hashes. The ring keeps token
positions stable as membership changes. The traffic estimate weights one key
with the selected extra share and spreads remaining traffic evenly.
