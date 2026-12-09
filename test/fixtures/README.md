# Test fixtures

`paper-delivery.fixture.json` is a captured wire-contract example generated from the synthetic `valid_config_file.json`. It contains the normalized configuration, sealed paper payload, and an AES-GCM response encrypted with the test-only device key `ab` repeated 32 times.

The expected defaults and encrypted sample are stored values rather than results produced by the code under test. The desktop tests use only this local snapshot: they check import defaults, decrypt the captured paper, and serve the captured response over an ephemeral local HTTP server before testing offline login and password-based opening.

Backend routing, session authorization and database behavior remain covered by the backend's own tests. To update the wire contract, export a new synthetic sample and review the expected fields and cryptographic behavior together. Running this repository's tests requires no neighboring checkout.
