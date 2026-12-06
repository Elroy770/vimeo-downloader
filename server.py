#!/usr/bin/env python3
"""
Vimeo Downloader Server
Receives download requests from Chrome extension, downloads via yt-dlp,
uploads to Google Drive via rclone, and reports status back.
"""
import json
import os
import subprocess
import sys
import tempfile
import threading
from http.server import HTTPServer, BaseHTTPRequestHandler
from urllib.parse import urlparse, parse_qs
import uuid
import time

# Configuration
PORT = 18080
HOST = "0.0.0.0"
TEMP_DIR = "/tmp/vimeo_downloads"
DRIVE_REMOTE = "google_drive:"
DRIVE_BASE = "ono/mechina"  # Default base folder for course videos

# Ensure temp directory exists
os.makedirs(TEMP_DIR, exist_ok=True)

# Job storage
jobs = {}
jobs_lock = threading.Lock()

def get_remote_name():
    """Detect rclone remote name."""
    try:
        result = subprocess.run(
            ["rclone", "listremotes"],
            capture_output=True, text=True, timeout=10
        )
        remotes = [r.strip().rstrip(":") for r in result.stdout.strip().split("\n") if r.strip()]
        return remotes[0] if remotes else "google_drive"
    except:
        return "google_drive"

REMOTE_NAME = get_remote_name()
DRIVE_REMOTE_PATH = f"{REMOTE_NAME}:{DRIVE_BASE}"

class DownloadJob:
    def __init__(self, job_id, url, download_type, quality, drive_folder, cookies=None, referrer=None):
        self.job_id = job_id
        self.url = url
        self.download_type = download_type  # video, audio, subtitles
        self.quality = quality
        self.drive_folder = drive_folder
        self.cookies = cookies  # Netscape cookies format string
        self.referrer = referrer  # Embedding page origin for domain-whitelisted videos
        self.status = "queued"
        self.progress = 0
        self.message = ""
        self.filename = None
        self.created_at = time.time()
        self.updated_at = time.time()

    def update(self, status=None, progress=None, message=None, filename=None):
        with jobs_lock:
            if status: self.status = status
            if progress is not None: self.progress = progress
            if message: self.message = message
            if filename: self.filename = filename
            self.updated_at = time.time()

    def to_dict(self):
        return {
            "job_id": self.job_id,
            "url": self.url,
            "type": self.download_type,
            "quality": self.quality,
            "drive_folder": self.drive_folder,
            "status": self.status,
            "progress": self.progress,
            "message": self.message,
            "filename": self.filename,
            "created_at": self.created_at,
            "updated_at": self.updated_at,
        }

def download_with_ytdlp(job: DownloadJob):
    """Download using yt-dlp."""
    job.update(status="downloading", message="Downloading from Vimeo...")
    
    # Create temp directory for this job
    job_dir = os.path.join(TEMP_DIR, job.job_id)
    os.makedirs(job_dir, exist_ok=True)
    job_dir = os.path.abspath(job_dir)
    
    # Build yt-dlp command
    cmd = ["yt-dlp", "--no-warnings", "-o", os.path.join(job_dir, "%(title)s.%(ext)s")]
    
    # Handle cookies if provided
    cookies_file = None
    if job.cookies:
        cookies_file = os.path.join(job_dir, "cookies.txt")
        with open(cookies_file, "w") as f:
            f.write(job.cookies)
        cmd.extend(["--cookies", cookies_file])
    
    # Handle referrer for domain-whitelisted embed videos
    if job.referrer:
        cmd.extend(["--referer", job.referrer])
    
    if job.download_type == "video":
        if job.quality and job.quality != "best":
            cmd.extend(["-f", f"bestvideo[height<={job.quality}]+bestaudio/best[height<={job.quality}]/best"])
        else:
            cmd.extend(["-f", "bestvideo+bestaudio/best"])
        cmd.extend(["--merge-output-format", "mp4"])
    elif job.download_type == "audio":
        cmd.extend(["-x", "--audio-format", "m4a", "--audio-quality", "0"])
    elif job.download_type == "subtitles":
        cmd.extend(["--write-auto-sub", "--write-sub", "--sub-langs", "all", "--skip-download"])
    
    cmd.append(job.url)
    
    job.update(message="Running yt-dlp...")
    
    try:
        result = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            timeout=3600  # 1 hour timeout
        )
        
        if result.returncode != 0:
            job.update(status="failed", message=f"yt-dlp failed: {result.stderr[:500]}")
            return
        
        # Find downloaded files
        files = [f for f in os.listdir(job_dir) if os.path.isfile(os.path.join(job_dir, f))]
        if not files:
            job.update(status="failed", message="No files downloaded")
            return
        
        job.update(status="uploading", progress=50, message="Uploading to Google Drive...")
        
        # Upload to Drive
        drive_path = f"{DRIVE_REMOTE_PATH}/{job.drive_folder}" if job.drive_folder else DRIVE_REMOTE_PATH
        
        upload_cmd = ["rclone", "copy", job_dir, drive_path, "--stats", "0"]
        upload_result = subprocess.run(
            upload_cmd,
            capture_output=True,
            text=True,
            timeout=3600
        )
        
        if upload_result.returncode != 0:
            job.update(status="failed", message=f"Upload failed: {upload_result.stderr[:500]}")
            return
        
        job.update(status="completed", progress=100, message="Download and upload complete!", filename=files[0])
        
    except subprocess.TimeoutExpired:
        job.update(status="failed", message="Download timed out")
    except Exception as e:
        job.update(status="failed", message=f"Error: {str(e)}")
    finally:
        # Cleanup temp files
        try:
            import shutil
            shutil.rmtree(job_dir, ignore_errors=True)
        except:
            pass

class VimeoHandler(BaseHTTPRequestHandler):
    def do_GET(self):
        parsed = urlparse(self.path)
        
        if parsed.path == "/health":
            self.send_json({"status": "ok", "remote": REMOTE_NAME})
            return
        
        if parsed.path == "/jobs":
            with jobs_lock:
                job_list = [j.to_dict() for j in jobs.values()]
            self.send_json({"jobs": job_list})
            return
        
        if parsed.path.startswith("/jobs/"):
            job_id = parsed.path.split("/")[-1]
            with jobs_lock:
                job = jobs.get(job_id)
            if job:
                self.send_json(job.to_dict())
            else:
                self.send_json({"error": "Job not found"}, 404)
            return
        
        if parsed.path == "/drive-folders":
            # List folders in Drive base or subpath
            query = parse_qs(parsed.query)
            subpath = query.get("path", [""])[0].strip()
            base_path = DRIVE_REMOTE_PATH
            if subpath:
                base_path = f"{DRIVE_REMOTE_PATH}/{subpath}"
            try:
                result = subprocess.run(
                    ["rclone", "lsd", base_path],
                    capture_output=True, text=True, timeout=30
                )
                folders = []
                for line in result.stdout.strip().split("\n"):
                    parts = line.split(None, 3)
                    if len(parts) >= 4:
                        folders.append(parts[3])
                self.send_json({"folders": folders, "path": subpath})
            except Exception as e:
                self.send_json({"error": str(e)}, 500)
            return
        
        self.send_json({"error": "Not found"}, 404)
    
    def do_POST(self):
        parsed = urlparse(self.path)
        
        if parsed.path == "/download":
            length = int(self.headers.get('Content-Length', 0))
            body = self.rfile.read(length) if length > 0 else b'{}'
            
            try:
                data = json.loads(body.decode('utf-8'))
            except:
                self.send_json({"error": "Invalid JSON"}, 400)
                return
            
            url = data.get("url", "").strip()
            download_type = data.get("type", "video").strip().lower()
            quality = data.get("quality", "").strip()
            drive_folder = data.get("drive_folder", "").strip()
            cookies = data.get("cookies", "").strip() if data.get("cookies") else None
            referrer = data.get("referrer", "").strip() if data.get("referrer") else None
            
            if not url:
                self.send_json({"error": "URL is required"}, 400)
                return
            
            if download_type not in ["video", "audio", "subtitles"]:
                self.send_json({"error": "Invalid type"}, 400)
                return
            
            job_id = str(uuid.uuid4())[:8]
            job = DownloadJob(job_id, url, download_type, quality, drive_folder, cookies, referrer)
            
            with jobs_lock:
                jobs[job_id] = job
            
            # Start download in background thread
            thread = threading.Thread(target=download_with_ytdlp, args=(job,), daemon=True)
            thread.start()
            
            self.send_json({"job_id": job_id, "status": "queued"})
            return
        
        if parsed.path == "/create-folder":
            length = int(self.headers.get('Content-Length', 0))
            body = self.rfile.read(length) if length > 0 else b'{}'
            
            try:
                data = json.loads(body.decode('utf-8'))
            except:
                self.send_json({"error": "Invalid JSON"}, 400)
                return
            
            folder_path = data.get("path", "").strip()
            if not folder_path:
                self.send_json({"error": "Path is required"}, 400)
                return
            
            # Create folder using rclone mkdir
            full_path = f"{DRIVE_REMOTE_PATH}/{folder_path}" if folder_path else DRIVE_REMOTE_PATH
            try:
                result = subprocess.run(
                    ["rclone", "mkdir", full_path],
                    capture_output=True, text=True, timeout=30
                )
                if result.returncode == 0:
                    self.send_json({"success": True, "path": folder_path})
                else:
                    self.send_json({"error": result.stderr[:500]}, 500)
            except Exception as e:
                self.send_json({"error": str(e)}, 500)
            return
        
        self.send_json({"error": "Not found"}, 404)
    
    def do_OPTIONS(self):
        # CORS preflight
        self.send_response(200)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()
    
    def send_json(self, data, status=200):
        body = json.dumps(data).encode('utf-8')
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)
    
    def log_message(self, format, *args):
        # Suppress default logging, use print instead
        sys.stderr.write("[%s] %s\n" % (self.log_date_time_string(), format % args))

def main():
    print(f"Vimeo Downloader Server starting on {HOST}:{PORT}")
    print(f"Drive remote: {DRIVE_REMOTE_PATH}")
    print(f"Temp dir: {TEMP_DIR}")
    
    server = HTTPServer((HOST, PORT), VimeoHandler)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down...")
        server.shutdown()

if __name__ == "__main__":
    main()
