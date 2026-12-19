"""Bounded upload reading so a huge file cannot exhaust worker RAM."""
from fastapi import HTTPException, UploadFile

MAX_EXCEL_UPLOAD_BYTES = 25 * 1024 * 1024  # 25 MB, same cap as media upload
MAX_EXCEL_CARDS = 20000


async def read_upload_limited(file: UploadFile, max_bytes: int = MAX_EXCEL_UPLOAD_BYTES) -> bytes:
    chunks = []
    total = 0
    while True:
        chunk = await file.read(1024 * 1024)
        if not chunk:
            break
        total += len(chunk)
        if total > max_bytes:
            raise HTTPException(
                status_code=413,
                detail=f"File quá lớn. Giới hạn tối đa là {max_bytes // (1024 * 1024)}MB.",
            )
        chunks.append(chunk)
    return b"".join(chunks)


def check_card_count(cards) -> None:
    if len(cards) > MAX_EXCEL_CARDS:
        raise HTTPException(
            status_code=413,
            detail=f"File có quá nhiều thẻ ({len(cards)}). Giới hạn tối đa là {MAX_EXCEL_CARDS} thẻ mỗi lần import.",
        )
