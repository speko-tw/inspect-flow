"""SUP-R49：串流解析前限制總量，文字在累積前另限 16 KiB。"""

from fastapi import Request
from python_multipart import MultipartParser
from python_multipart.multipart import parse_options_header

from app.mail.support_input import MAX_IMAGES

MAX_PARTS = MAX_IMAGES + 6
TEXT_LIMIT = 16 * 1024


async def read_report(
    request: Request, image_limit: int
) -> tuple[dict[str, str], list[bytes]]:
    """不信 Content-Length；每個 chunk 與欄位均先計數才保存。"""
    content_type, options = parse_options_header(
        request.headers.get("content-type", "")
    )
    boundary = options.get(b"boundary", b"")
    if content_type != b"multipart/form-data" or not 1 <= len(boundary) <= 70:
        raise ValueError("multipart required")
    fields: dict[str, str] = {}
    files: list[bytes] = []
    state: dict = {}
    text_bytes = 0
    complete = False
    parts = 0
    file_parts = 0

    def begin():
        nonlocal parts
        parts += 1
        if parts > MAX_PARTS:
            raise ValueError("part limit")
        state.clear()
        state.update(
            headers={},
            key=bytearray(),
            value=bytearray(),
            data=bytearray(),
            header_bytes=0,
        )

    def header_field(data, start, end):
        state["key"].extend(data[start:end])
        check_header(end - start)

    def header_value(data, start, end):
        state["value"].extend(data[start:end])
        check_header(end - start)

    def check_header(size):
        state["header_bytes"] += size
        if state["header_bytes"] > 8192:
            raise ValueError("header limit")

    def header_end():
        key = bytes(state["key"]).lower()
        if key in state["headers"]:
            raise ValueError("duplicate header")
        state["headers"][key] = bytes(state["value"])
        state["key"].clear()
        state["value"].clear()

    def headers_done():
        nonlocal file_parts
        disposition, params = parse_options_header(
            state["headers"].get(b"content-disposition", b"")
        )
        name = params.get(b"name", b"").decode("ascii")
        is_file = b"filename" in params
        if is_file:
            file_parts += 1
            if file_parts > MAX_IMAGES:
                raise ValueError("file limit")
        if disposition != b"form-data" or (
            (is_file and name != "images")
            or (
                not is_file
                and (
                    name in fields
                    or name
                    not in {
                        "category",
                        "description",
                        "email",
                        "name",
                        "page",
                        "retry",
                    }
                )
            )
        ):
            raise ValueError("field")
        state.update(name=name, is_file=is_file)

    def part_data(data, start, end):
        nonlocal text_bytes
        if not state["is_file"]:
            text_bytes += end - start
            if text_bytes > TEXT_LIMIT:
                raise ValueError("text limit")
        state["data"].extend(data[start:end])

    def part_end():
        if state["is_file"]:
            files.append(bytes(state["data"]))
        else:
            fields[state["name"]] = bytes(state["data"]).decode("utf-8")

    def finish():
        nonlocal complete
        complete = True

    parser = MultipartParser(
        boundary,
        {
            "on_part_begin": begin,
            "on_header_field": header_field,
            "on_header_value": header_value,
            "on_header_end": header_end,
            "on_headers_finished": headers_done,
            "on_part_data": part_data,
            "on_part_end": part_end,
            "on_end": finish,
        },
    )
    total = 0
    async for chunk in request.stream():
        total += len(chunk)
        if total > image_limit + 256 * 1024:
            raise ValueError("request limit")
        parser.write(chunk)
    parser.finalize()
    if not complete:
        raise ValueError("incomplete multipart")
    return fields, files
