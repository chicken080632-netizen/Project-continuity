"""Local-only EmbeddingGemma ONNX worker. One JSON request via stdin."""
import base64
import hashlib
import json
import os
from pathlib import Path
import sys


def main():
    request = json.loads(sys.stdin.buffer.read())
    if request.get('packages'):
        sys.path.insert(0, request['packages'])
    os.environ['TOKENIZERS_PARALLELISM'] = 'false'
    import numpy as np
    import onnxruntime as ort
    from tokenizers import Tokenizer

    root = Path(request['model'])
    model = root / 'onnx' / 'model_quantized.onnx'
    tokenizer = root / 'tokenizer.json'
    h = hashlib.sha256(b'embeddinggemma-768-retrieval-v1')
    for p in [tokenizer, model, Path(str(model) + '_data')]:
        with p.open('rb') as f:
            while chunk := f.read(1024 * 1024):
                h.update(chunk)
    fingerprint = h.hexdigest()
    if request.get('expected') and request['expected'] != fingerprint:
        raise ValueError('Model changed. Rebuild using semantic-index --rebuild.')
    tok = Tokenizer.from_file(str(tokenizer))
    tok.enable_truncation(max_length=512)
    tok.enable_padding(pad_id=0, pad_token='<pad>')
    settings = ort.SessionOptions()
    settings.intra_op_num_threads = min(os.cpu_count() or 2, 4)
    settings.inter_op_num_threads = 1
    session = ort.InferenceSession(str(model), sess_options=settings, providers=['CPUExecutionProvider'])
    texts = request['texts']
    result = []
    for start in range(0, len(texts), 8):
        items = tok.encode_batch(texts[start:start+8])
        data = {'input_ids': np.asarray([x.ids for x in items], dtype=np.int64),
                'attention_mask': np.asarray([x.attention_mask for x in items], dtype=np.int64)}
        vectors = session.run(['sentence_embedding'], data)[0]
        for v in vectors:
            n = np.linalg.norm(v)
            if v.shape != (768,) or not np.isfinite(n) or n <= 0:
                raise ValueError('Invalid sentence embedding')
            result.append(base64.b64encode((v / n).astype('<f4').tobytes()).decode('ascii'))
    print(json.dumps({'fingerprint': fingerprint, 'vectors': result}))


if __name__ == '__main__':
    try:
        main()
    except Exception as err:
        print(type(err).__name__ + ': ' + str(err)[:300], file=sys.stderr)
        sys.exit(1)
