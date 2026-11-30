# -*- coding: utf-8 -*-
"""Offline tests for SaluteJazz SDK JWT generation."""
import base64
import json
import os
import unittest
import uuid
from unittest.mock import patch

import jwt
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat

from salutejazz_api import SaluteJazzApiError, create_transport_token


def _b64url(value: bytes) -> str:
    return base64.urlsafe_b64encode(value).decode("ascii").rstrip("=")


class SaluteJazzTokenTests(unittest.TestCase):
    def setUp(self):
        self.private_key = ec.generate_private_key(ec.SECP384R1())
        numbers = self.private_key.private_numbers()
        public = numbers.public_numbers
        size = 48
        jwk = {
            "kty": "EC",
            "crv": "P-384",
            "kid": str(uuid.uuid4()),
            "d": _b64url(numbers.private_value.to_bytes(size, "big")),
            "x": _b64url(public.x.to_bytes(size, "big")),
            "y": _b64url(public.y.to_bytes(size, "big")),
        }
        self.public_key = self.private_key.public_key()
        secret = {"projectId": str(uuid.uuid4()), "key": jwk}
        self.encoded = _b64url(json.dumps(secret).encode("utf-8"))

    def test_creates_short_lived_es384_token(self):
        subject = str(uuid.uuid4())
        with patch.dict(os.environ, {
            "SALUTEJAZZ_SDK_KEY": self.encoded,
            "SALUTEJAZZ_SUBJECT_ID": subject,
        }):
            token = create_transport_token("Тестовый организатор")
        decoded = jwt.decode(token, self.public_key, algorithms=["ES384"])
        self.assertEqual(decoded["sub"], subject)
        self.assertEqual(decoded["userName"], "Тестовый организатор")
        self.assertLessEqual(decoded["exp"] - decoded["iat"], 120)

    def test_requires_sdk_key(self):
        with patch.dict(os.environ, {
            "SALUTEJAZZ_SDK_KEY": "",
            "SALUTEJAZZ_SUBJECT_ID": str(uuid.uuid4()),
        }):
            with self.assertRaises(SaluteJazzApiError):
                create_transport_token("Организатор")

    def test_rejects_non_uuid4_subject(self):
        with patch.dict(os.environ, {
            "SALUTEJAZZ_SDK_KEY": self.encoded,
            "SALUTEJAZZ_SUBJECT_ID": "00000000-0000-0000-0000-000000000000",
        }):
            with self.assertRaises(SaluteJazzApiError):
                create_transport_token("Организатор")


if __name__ == "__main__":
    unittest.main()
