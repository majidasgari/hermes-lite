# openWakeWord assets

- `melspectrogram.onnx`, `embedding_model.onnx`, `hey_jarvis_v0.1.onnx`, `alexa_v0.1.onnx`, `hey_mycroft_v0.1.onnx`
- Source: https://github.com/dscripka/openWakeWord/releases/tag/v0.5.1
- License: Apache-2.0 (see `LICENSE` in this directory)
- Served locally from `/vendor/openwakeword/` and cached on device in IndexedDB/Cache API.

# hermes-lite light wake engine
Models embedded in the binary and unpacked to ~/.local/share/hermes-lite/tinyasr for the
optional lighter openWakeWord wake engine (Silero VAD + melspectrogram -> embedding -> wake).
`alexa_test.wav` (openWakeWord test data, Apache-2.0) is only used by `cargo test`.
