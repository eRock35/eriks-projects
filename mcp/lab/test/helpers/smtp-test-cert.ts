// Test-only TLS material for the fake SMTP server: a self-signed certificate
// for localhost / 127.0.0.1 (valid until 2126) and its private key. It is
// trusted only by the tests, which pass it to the mailer as `ca`. It protects
// nothing and must never be used outside the tests.

export const TEST_SMTP_CERT = `-----BEGIN CERTIFICATE-----
MIIBmzCCAUGgAwIBAgIUYuQU98NF01FpL1CCFgumMxNN0rwwCgYIKoZIzj0EAwIw
FDESMBAGA1UEAwwJbG9jYWxob3N0MCAXDTI2MTIxMzAyNTUwMVoYDzIxMjYxMTE5
MDI1NTAxWjAUMRIwEAYDVQQDDAlsb2NhbGhvc3QwWTATBgcqhkjOPQIBBggqhkjO
PQMBBwNCAARNKwcktB+lbosU/0n66bl2uI8+7qOLERW3cW97B0jWew03Vs0I0jlr
UpvAg7JXywqak46U6fRYtBHIeVHc5UDgo28wbTAdBgNVHQ4EFgQUzbGoIrAWkvjW
++V95twOgmqnhugwHwYDVR0jBBgwFoAUzbGoIrAWkvjW++V95twOgmqnhugwDwYD
VR0TAQH/BAUwAwEB/zAaBgNVHREEEzARgglsb2NhbGhvc3SHBH8AAAEwCgYIKoZI
zj0EAwIDSAAwRQIgDuGadTGc/z48prsV21vSbgEhADYamZen+m4AC2Vw594CIQCi
qqSxzcRBxUSl7DYkxc0onSs3BFOSSWX9ceG/0Gh6wA==
-----END CERTIFICATE-----
`;

export const TEST_SMTP_KEY = `-----BEGIN PRIVATE KEY-----
MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQgX70cBiOoixsDd5sz
G15lXm73TaEdgtroEPOGEXK9gNyhRANCAARNKwcktB+lbosU/0n66bl2uI8+7qOL
ERW3cW97B0jWew03Vs0I0jlrUpvAg7JXywqak46U6fRYtBHIeVHc5UDg
-----END PRIVATE KEY-----
`;
