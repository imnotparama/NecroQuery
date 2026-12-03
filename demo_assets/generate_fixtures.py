#!/usr/bin/env python3
"""Generate demo_assets/store.sqlite and demo_assets/payment_gateway.log"""
import sqlite3, random
from pathlib import Path
from datetime import datetime, timedelta, timezone

OUT = Path(__file__).parent
random.seed(42)

db_path = OUT / 'store.sqlite'
db_path.unlink(missing_ok=True)
conn = sqlite3.connect(str(db_path))
conn.executescript("""
CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT UNIQUE NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE products (id INTEGER PRIMARY KEY, name TEXT NOT NULL, price REAL NOT NULL, stock INTEGER NOT NULL DEFAULT 0);
CREATE TABLE orders (id INTEGER PRIMARY KEY, customer_id INTEGER, product_id INTEGER, quantity INTEGER NOT NULL DEFAULT 1, total_price REAL NOT NULL, status TEXT NOT NULL DEFAULT 'pending', created_at TEXT NOT NULL);
""")
names = ['Alice Chen','Bob Smith','Carol Jones','Dave Kim','Eve Patel','Frank Lee','Grace Wu','Hank Brown']
for i, name in enumerate(names, 1):
    conn.execute("INSERT INTO customers VALUES (?,?,?,?)", (i, name, f'{name.lower().replace(" ",".")}@example.com', (datetime(2024,1,1,tzinfo=timezone.utc)+timedelta(days=i*10)).isoformat()))
products = [(1,'Laptop Pro',1299.99,50),(2,'Wireless Mouse',29.99,200),(3,'USB-C Hub',49.99,150),(4,'4K Monitor',599.99,30),(5,'Keyboard',79.99,100),(6,'Webcam HD',89.99,75)]
conn.executemany("INSERT INTO products VALUES (?,?,?,?)", products)
statuses = ['completed','completed','completed','pending','failed','refunded']
start = datetime(2024,10,1,tzinfo=timezone.utc)
for i in range(1, 101):
    cid=random.randint(1,8); pid=random.randint(1,6); qty=random.randint(1,3)
    price=products[pid-1][2]*qty; status=random.choice(statuses)
    conn.execute("INSERT INTO orders VALUES (?,?,?,?,?,?,?)",(i,cid,pid,qty,price,status,(start+timedelta(hours=i*2)).isoformat()))
conn.commit(); conn.close()
print(f'Created {db_path}')

log_path = OUT / 'payment_gateway.log'
messages = ['Payment authorisation request received','Payment processed successfully','Card tokenisation complete','Retry attempt for failed transaction','Payment declined: insufficient funds','Gateway timeout - retrying','Fraud score above threshold','Transaction rolled back']
user_ids = ['u001','u002','u003','u004','u005',None,None]
severities = ['INFO','INFO','INFO','WARN','ERROR']
lines = []
start = datetime(2024,10,1,8,0,0,tzinfo=timezone.utc)
for i in range(200):
    ts=(start+timedelta(minutes=i*3+random.randint(0,2))).strftime('%Y-%m-%dT%H:%M:%SZ')
    sev=random.choice(severities); msg=random.choice(messages); uid=random.choice(user_ids)
    # Use bracketed severity format expected by Log_Parser: [SEVERITY]
    lines.append(f'{ts} [{sev}] user_id={uid} {msg}' if uid else f'{ts} [{sev}] {msg}')
log_path.write_text('\n'.join(lines)+'\n')
print(f'Created {log_path} ({len(lines)} lines)')
