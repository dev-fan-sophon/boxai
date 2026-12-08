#!/usr/bin/env python3
"""Publish private host health and verified database backups to the backup bucket."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
import time

import boto3

ROOT = Path('/opt/boxai')


def parse_env_file(path: Path) -> dict[str, str]:
    values: dict[str, str] = {}
    for raw_line in path.read_text().splitlines():
        line = raw_line.strip()
        if not line or line.startswith('#') or '=' not in line:
            continue
        key, val = line.split('=', 1)
        key = key.strip()
        val = val.strip()
        if len(val) >= 2 and val[0] == val[-1] and val[0] in ("'", '"'):
            val = val[1:-1]
        values[key] = val
    return values


def open_private(path: Path):
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    return os.fdopen(fd, 'wb')


def main():
    if len(sys.argv) < 2 or sys.argv[1] not in ('backup', 'health'):
        raise SystemExit('Usage: health-backup.py <backup|health>')
    mode = sys.argv[1]
    config = parse_env_file(ROOT / 'backup.env')
    client = boto3.client('s3', endpoint_url=config['S3_ENDPOINT'], region_name='auto', aws_access_key_id=config['S3_ACCESS_KEY_ID'], aws_secret_access_key=config['S3_SECRET_ACCESS_KEY'])
    bucket = config['S3_BUCKET']
    pg = ['docker', 'run', '--rm', '--network', 'host', '--env-file', str(ROOT / 'postgres-client.env'), '-v', f'{ROOT}/ovh-postgres-ca.pem:{ROOT}/ovh-postgres-ca.pem:ro,z', 'postgres:18-alpine']
    backups_dir = ROOT / 'backups'
    backups_dir.mkdir(parents=True, exist_ok=True)
    if mode == 'backup':
        path = backups_dir / (time.strftime('%Y%m%dT%H%M%SZ', time.gmtime()) + '.dump')
        try:
            with open_private(path) as output:
                subprocess.run([*pg, 'pg_dump', '-Fc', '--no-owner', '--no-acl'], stdout=output, check=True, timeout=1800)
        except Exception:
            path.unlink(missing_ok=True)
            raise
        settings = path.with_suffix('.tar.gz')
        try:
            with open_private(settings) as output:
                with tarfile.open(fileobj=output, mode='w:gz') as archive:
                    for filename in ('.env', 'chat.env', 'ovh-postgres-ca.pem', 'postgres-client.env'):
                        archive.add(ROOT / filename, arcname='opt/boxai/' + filename)
                    archive.add('/etc/nginx', arcname='etc/nginx')
                    archive.add('/etc/letsencrypt', arcname='etc/letsencrypt')
        except Exception:
            settings.unlink(missing_ok=True)
            raise
        for source, prefix in ((path, 'ovh/postgres/'), (settings, 'ovh/config/')):
            with source.open('rb') as content:
                digest = hashlib.file_digest(content, 'sha256').hexdigest()
            key = prefix + source.name
            client.upload_file(str(source), bucket, key, ExtraArgs={'Metadata': {'sha256': digest}})
            # Read back the uploaded object; metadata alone does not prove integrity.
            response = client.get_object(Bucket=bucket, Key=key)
            remote_hash = hashlib.sha256()
            for chunk in response['Body'].iter_chunks(1024 * 1024):
                remote_hash.update(chunk)
            response['Body'].close()
            if remote_hash.hexdigest() != digest:
                raise RuntimeError('Backup read-back checksum mismatch')
            print('BACKUP_VERIFIED', key, source.stat().st_size, digest)
        (backups_dir / 'last-success').write_text(str(int(time.time())))
        for old in [*backups_dir.glob('*.dump'), *backups_dir.glob('*.tar.gz')]:
            if old.stat().st_mtime < time.time() - 7 * 86400:
                old.unlink()
        return
    errors = []
    # Rolling deploys run the gateway and chat as boxai@<port> and
    # boxai-chat@<port>; during the first switch the legacy units still serve.
    for pattern in (('boxai.service', 'boxai@*.service'), ('boxai-chat.service', 'boxai-chat@*.service')):
        try:
            active = subprocess.run(['systemctl', 'list-units', '--type=service', '--state=active', '--no-legend', '--plain', *pattern],
                                    capture_output=True, text=True, timeout=15)
            if active.returncode or not active.stdout.strip():
                errors.append(pattern[0].removesuffix('.service') + ' inactive')
        except subprocess.TimeoutExpired:
            errors.append(pattern[0].removesuffix('.service') + ' status timed out')
    for name in ('nginx', 'docker'):
        try:
            if subprocess.run(['systemctl', 'is-active', '--quiet', name], timeout=15).returncode:
                errors.append(name + ' inactive')
        except subprocess.TimeoutExpired:
            errors.append(name + ' status timed out')
    try:
        redis = subprocess.run(['docker', 'exec', 'boxai-redis', 'redis-cli', 'ping'], capture_output=True, text=True, timeout=15)
        if redis.returncode or redis.stdout.strip() != 'PONG':
            errors.append('Redis ping failed')
    except subprocess.TimeoutExpired:
        errors.append('Redis ping timed out')
    try:
        database = subprocess.run([*pg, 'psql', '-Atc', 'SELECT 1'], capture_output=True, text=True, timeout=30)
        if database.returncode or database.stdout.strip() != '1':
            errors.append('PostgreSQL connection failed')
    except subprocess.TimeoutExpired:
        errors.append('PostgreSQL connection timed out')
    disk = shutil.disk_usage(ROOT)
    if disk.free / disk.total < 0.15:
        errors.append('Disk free space below 15%')
    memory = {line.split(':')[0]: int(line.split()[1]) for line in Path('/proc/meminfo').read_text().splitlines()}
    if memory['MemAvailable'] / memory['MemTotal'] < 0.1:
        errors.append('Available memory below 10%')
    load = os.getloadavg()[1]
    if load > (os.cpu_count() or 1) * 1.5:
        errors.append('5-minute load exceeds 1.5 times CPU count')
    marker = backups_dir / 'last-success'
    try:
        last_success = int(marker.read_text().strip()) if marker.exists() else None
    except ValueError:
        last_success = None
    if last_success is None or time.time() - last_success > 26 * 3600:
        errors.append('Verified backup older than 26 hours')
    data = {'timestamp': int(time.time()), 'errors': errors, 'disk_free_bytes': disk.free, 'memory_available_kib': memory['MemAvailable'], 'load5': load}
    client.put_object(Bucket=bucket, Key='ovh/monitor/heartbeat.json', Body=json.dumps(data).encode(), ContentType='application/json')
    print('HEALTH_PUBLISHED', 'healthy' if not errors else ', '.join(errors))


if __name__ == '__main__':
    main()
