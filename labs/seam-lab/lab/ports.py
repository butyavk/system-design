import os


def url(process, default):
    return f"http://127.0.0.1:{os.environ.get(process + '_PORT', default)}"
