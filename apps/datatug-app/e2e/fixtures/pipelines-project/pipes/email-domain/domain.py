#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
"""email-domain: NDJSON strings in, the domain of each address out."""
import json
import sys

for line in sys.stdin:
    if not line.strip():
        continue
    value = json.loads(line)
    domain = value.rsplit("@", 1)[-1].lower() if isinstance(value, str) else ""
    sys.stdout.write(json.dumps(domain) + "\n")
    sys.stdout.flush()
