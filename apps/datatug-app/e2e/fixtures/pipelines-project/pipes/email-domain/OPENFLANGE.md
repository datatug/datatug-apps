---
spec: openflange.org/pipe/v0.1
id: email-domain
version: 0.1.0
title: E-mail domain
description: Takes the domain part of each e-mail address (a Python script; needs a subprocess).
license: Apache-2.0
keywords: [email, domain, python, example]
maturity: experimental
scope: record
cardinality: one-to-one
deterministic: true
inputs:
  email:
    description: E-mail addresses, one JSON string per NDJSON line.
    schema:
      format: json-schema
      definition: {type: string}
outputs:
  domain:
    description: The part after the last `@`, in lower case.
    schema:
      format: json-schema
      definition: {type: string}
implementation:
  type: script
  language: python
  path: domain.py
permissions:
  subprocess: true
---
# E-mail domain

Implements the [OpenFlange](https://openflange.org/) specification.

A test fixture: a pipe that runs as a Python process, so a server runs it over
HTTP only when its operator allowed it (`datatug serve --allow-pipes=python:pipes/email-domain`).
