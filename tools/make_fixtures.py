# 解読工房のテスト用の見本（tests/fixtures）を作る。使い方: python tools/make_fixtures.py tests/fixtures （Pillow が必要）
import sys, os, json, zlib, struct, io
from PIL import Image
OUT = sys.argv[1]; os.makedirs(OUT, exist_ok=True)

def chunk(t, d):
    c = struct.pack('>I', len(d)) + t + d
    return c + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)

def png(w, h, texts=(), color=(40, 60, 90)):
    raw = b''.join(b'\x00' + bytes(color) * w for _ in range(h))
    out = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0))
    for kind, key, val in texts:
        if kind == 'tEXt':
            out += chunk(b'tEXt', key.encode('latin1') + b'\x00' + val.encode('utf-8'))
        elif kind == 'iTXt-z':
            out += chunk(b'iTXt', key.encode('latin1') + b'\x00\x01\x00' + b'\x00' + b'\x00' + zlib.compress(val.encode('utf-8')))
        elif kind == 'zTXt':
            out += chunk(b'zTXt', key.encode('latin1') + b'\x00\x00' + zlib.compress(val.encode('utf-8')))
    out += chunk(b'IDAT', zlib.compress(raw)) + chunk(b'IEND', b'')
    return out

def save(name, data):
    with open(os.path.join(OUT, name), 'wb') as f: f.write(data)

POS = '1girl, 夕焼けの教室, (blue ribbon:1.2), smile BREAK window light, <lora:sample_v2:0.8>'
NEG = 'lowres, bad hands'
API = {
  "3": {"class_type": "KSampler", "_meta": {"title": "KSampler"}, "inputs": {"seed": 123456789, "steps": 28, "cfg": 4.5, "sampler_name": "euler_ancestral", "scheduler": "normal", "denoise": 1, "model": ["10", 0], "positive": ["6", 0], "negative": ["7", 0], "latent_image": ["5", 0]}},
  "4": {"class_type": "CheckpointLoaderSimple", "_meta": {"title": "Load Checkpoint"}, "inputs": {"ckpt_name": "animaModel_v10.safetensors"}},
  "5": {"class_type": "EmptyLatentImage", "_meta": {"title": "Empty Latent Image"}, "inputs": {"width": 832, "height": 1216, "batch_size": 1}},
  "6": {"class_type": "CLIPTextEncode", "_meta": {"title": "Positive"}, "inputs": {"text": POS, "clip": ["10", 1]}},
  "7": {"class_type": "CLIPTextEncode", "_meta": {"title": "Negative"}, "inputs": {"text": NEG, "clip": ["10", 1]}},
  "8": {"class_type": "VAEDecode", "_meta": {"title": "VAE Decode"}, "inputs": {"samples": ["3", 0], "vae": ["4", 2]}},
  "9": {"class_type": "SaveImage", "_meta": {"title": "Save Image"}, "inputs": {"filename_prefix": "ComfyUI", "images": ["8", 0]}},
  "10": {"class_type": "LoraLoader", "_meta": {"title": "Load LoRA"}, "inputs": {"lora_name": "sample_v2.safetensors", "strength_model": 0.8, "strength_clip": 0.6, "model": ["4", 0], "clip": ["4", 1]}},
  "20": {"class_type": "PrimitiveStringMultiline", "_meta": {"title": "メモ"}, "inputs": {"value": "メモ：衣装B"}},
}
# UI 形式の workflow（API と同じ形の小さいもの。17 番はミュートしたノード）
WF = {
  "last_node_id": 17, "last_link_id": 6,
  "nodes": [
    {"id": 3, "type": "KSampler", "mode": 0, "inputs": [{"name": "model", "link": 1}, {"name": "positive", "link": 2}, {"name": "negative", "link": 3}, {"name": "latent_image", "link": 4}], "widgets_values": [987654321, "randomize", 20, 6.0, "dpmpp_2m", "karras", 1.0]},
    {"id": 4, "type": "CheckpointLoaderSimple", "mode": 0, "inputs": [], "widgets_values": ["wfModel_v2.safetensors"]},
    {"id": 5, "type": "EmptyLatentImage", "mode": 0, "inputs": [], "widgets_values": [768, 1024, 2]},
    {"id": 6, "type": "CLIPTextEncode", "title": "Positive", "mode": 0, "inputs": [{"name": "clip", "link": 5}], "widgets_values": ["workflow only positive, 図書室"]},
    {"id": 7, "type": "CLIPTextEncode", "title": "Negative", "mode": 0, "inputs": [{"name": "clip", "link": 6}], "widgets_values": ["workflow only negative"]},
    {"id": 17, "type": "CLIPTextEncode", "title": "Muted", "mode": 2, "inputs": [], "widgets_values": ["muted text should not appear"]},
  ],
  "links": [[1, 4, 0, 3, 0, "MODEL"], [2, 6, 0, 3, 1, "CONDITIONING"], [3, 7, 0, 3, 2, "CONDITIONING"], [4, 5, 0, 3, 3, "LATENT"], [5, 4, 1, 6, 0, "CLIP"], [6, 4, 1, 7, 0, "CLIP"]],
  "version": 0.4,
}
# 2 パス（3 と 13 は同じプロンプト → 1 つにまとまる。23 は別のプロンプト）
API2 = {
  "4": API["4"], "5": API["5"],
  "6": {"class_type": "CLIPTextEncode", "_meta": {"title": "Pos A"}, "inputs": {"text": "pass one prompt", "clip": ["4", 1]}},
  "7": {"class_type": "CLIPTextEncode", "_meta": {"title": "Neg"}, "inputs": {"text": "shared negative", "clip": ["4", 1]}},
  "26": {"class_type": "CLIPTextEncode", "_meta": {"title": "Pos B"}, "inputs": {"text": "hires detail prompt", "clip": ["4", 1]}},
  "3": {"class_type": "KSampler", "_meta": {"title": "Base"}, "inputs": {"seed": 1, "steps": 20, "cfg": 5, "sampler_name": "euler", "scheduler": "normal", "denoise": 1, "model": ["4", 0], "positive": ["6", 0], "negative": ["7", 0], "latent_image": ["5", 0]}},
  "13": {"class_type": "KSampler", "_meta": {"title": "Refine"}, "inputs": {"seed": 2, "steps": 10, "cfg": 5, "sampler_name": "euler", "scheduler": "normal", "denoise": 0.5, "model": ["4", 0], "positive": ["6", 0], "negative": ["7", 0], "latent_image": ["3", 0]}},
  "23": {"class_type": "KSampler", "_meta": {"title": "Hires"}, "inputs": {"seed": 3, "steps": 12, "cfg": 4, "sampler_name": "euler", "scheduler": "karras", "denoise": 0.35, "model": ["4", 0], "positive": ["26", 0], "negative": ["7", 0], "latent_image": ["13", 0]}},
}
A1 = 'masterpiece, 1girl, 白いワンピース\nNegative prompt: worst quality, bad anatomy\nSteps: 20, Sampler: Euler a, CFG scale: 7, Seed: 42, Size: 512x768'

api_s = json.dumps(API, ensure_ascii=False)
wf_s = json.dumps(WF, ensure_ascii=False)
save('comfy_api.png', png(64, 96, [('tEXt', 'prompt', api_s), ('tEXt', 'workflow', wf_s)]))
save('comfy_itxt.png', png(64, 96, [('iTXt-z', 'prompt', api_s)]))
save('comfy_ztxt.png', png(64, 96, [('zTXt', 'prompt', api_s)]))
save('comfy_2pass.png', png(48, 48, [('tEXt', 'prompt', json.dumps(API2))]))
nan_s = json.dumps({"6": API["6"], "7": API["7"], "4": API["4"], "10": API["10"], "3": dict(API["3"], inputs=dict(API["3"]["inputs"], denoise=0.75))}, ensure_ascii=False).replace('0.75', 'NaN')
save('comfy_nan.png', png(32, 32, [('tEXt', 'prompt', nan_s)]))
save('wf_only.png', png(40, 30, [('tEXt', 'workflow', wf_s)]))
save('a1111.png', png(32, 48, [('tEXt', 'parameters', A1)]))
save('no_meta.png', png(16, 16))
save('broken.png', png(16, 16, [('tEXt', 'prompt', '{not json')]))
with open(os.path.join(OUT, 'workflow.json'), 'w', encoding='utf-8') as f: f.write(wf_s)
with open(os.path.join(OUT, 'api_prompt.json'), 'w', encoding='utf-8') as f: f.write(api_s)
# WebP：ComfyUI の WebP 保存と同じく、EXIF に "prompt:{…}" を入れる
im = Image.new('RGB', (24, 24), (90, 40, 40)); ex = Image.Exif(); ex[0x010F] = 'prompt:' + json.dumps(API); ex[0x010E] = 'workflow:' + json.dumps(WF)
b = io.BytesIO(); im.save(b, 'WEBP', exif=ex.tobytes(), lossless=True); save('comfy_exif.webp', b.getvalue())
print(sorted(os.listdir(OUT)))
