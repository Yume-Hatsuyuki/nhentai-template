"""
common.py — nhentai "标签类" 接口的公共抓取逻辑

适用范围：
    nhentai 有一系列结构完全相同的分类接口，形如：
        GET https://nhentai.net/api/v2/tags/{category}?sort={sort}&page={page}
    已确认结构一致的分类（用真实响应核对过）：
        - tag       标签
        - artist    作者
    理论上同样适用于（结构大概率相同，未逐一核对）：
        - character 角色
        - group     社团
        - parody    原作/系列

    响应结构：
        {
            "result": [
                {
                    "id": int,
                    "type": str,          # 等于 category
                    "name": str,
                    "slug": str,
                    "url": str,
                    "count": int,
                    "description": str    # 可选字段，不是每条都有
                },
                ...
            ],
            "num_pages": int,
            "per_page": int,
            "total": int
        }

本模块提供与具体分类无关的核心逻辑（请求、重试、解析、去重、保存、命令行入口）。
具体分类脚本（tag.py / artist.py ...）只需要提供 category / field / label 这几个配置项。
"""

from __future__ import annotations

import argparse
import json
import shutil
import sys
import time
from pathlib import Path
from typing import Optional

import requests

# ---------------- 基本配置 ----------------
BASE_URL = "https://nhentai.net/api/v2/tags/{category}"

MAX_RETRIES = 5           # 单页最大重试次数
RETRY_DELAY_SEC = 60      # 请求失败（如触发 rate limit）后的等待时间
REQUEST_INTERVAL_SEC = 2  # 每次成功请求之间的间隔，避免请求过于频繁
# -------------------------------------------


def fetch_page(category: str, page: int, sort: str = "popular") -> Optional[dict]:
    """
    请求指定分类、指定页码的数据，内置重试。

    参数：
        category: 分类接口名，如 "tag" / "artist"
        page:     页码，从 1 开始
        sort:     排序方式，默认按热度 popular

    返回：
        成功返回该页的原始响应 JSON（dict，包含 result / num_pages / per_page / total）；
        重试次数用尽仍失败则返回 None
    """
    url = BASE_URL.format(category=category)
    params = {"sort": sort, "page": page}

    for attempt in range(1, MAX_RETRIES + 1):
        try:
            resp = requests.get(url, params=params, timeout=30)
            resp.raise_for_status()
            return resp.json()
        except requests.RequestException as e:
            print(f"[{category}] 第 {page} 页请求失败（第 {attempt} 次）：{e}", file=sys.stderr)
            if attempt < MAX_RETRIES:
                print(f"[{category}] 等待 {RETRY_DELAY_SEC} 秒后重试...")
                time.sleep(RETRY_DELAY_SEC)

    return None


def parse_item(raw: dict) -> dict:
    """
    把 API 返回的单条原始对象，整理成统一字段的 dict。

    保留全部已知字段；description 并非每条都有，缺失时补空字符串。
    """
    return {
        "id": raw.get("id"),
        "type": raw.get("type"),
        "name": raw.get("name"),
        "slug": raw.get("slug"),
        "url": raw.get("url"),
        "count": raw.get("count"),
        "description": raw.get("description", ""),
    }


# ============================================================
# 分页缓存 / 断点续传
#
# 思路：
#   1) 下载阶段：把每一页的原始响应存成 cache_dir/page_00001.json 这样的文件。
#      再次运行时，已存在的分页文件会被跳过，不重新发请求 —— 这就是"断点续传"。
#   2) 合并阶段：把缓存目录里落盘的所有分页文件按页码顺序读出来，
#      统一解析、去重，得到最终结果。
#
#   缓存目录默认与输出文件同名（去掉扩展名），放在输出文件的同一目录下。
#   例如 --out nhentai_tags.json 会对应缓存目录 nhentai_tags/。
# ============================================================

def cache_dir_for(out_path: str) -> Path:
    """根据输出文件路径，推导出对应的分页缓存目录路径（同目录、同名去掉扩展名）。"""
    return Path(out_path).with_suffix("")


def _page_cache_path(cache_dir: Path, page: int) -> Path:
    """单页缓存文件的路径。页码补零到 5 位，方便按文件名排序、肉眼查看。"""
    return cache_dir / f"page_{page:05d}.json"


def fetch_page_cached(
    category: str,
    page: int,
    cache_dir: Path,
    sort: str = "popular",
    force: bool = False,
) -> Optional[dict]:
    """
    带本地缓存的单页请求：

    - 若该页缓存文件已存在且未指定 force，直接读本地文件返回，不发网络请求。
    - 若缓存文件不存在、损坏，或指定了 force，则走网络请求；
      请求成功后写入缓存文件，供下次续传使用。

    返回值语义与 fetch_page 一致：成功返回 dict，彻底失败返回 None。
    """
    cache_path = _page_cache_path(cache_dir, page)

    if not force and cache_path.exists():
        try:
            with open(cache_path, "r", encoding="utf-8") as f:
                return json.load(f)
        except (json.JSONDecodeError, OSError) as e:
            print(f"[{category}] 缓存文件 {cache_path} 读取失败（{e}），将重新请求该页。",
                  file=sys.stderr)

    data = fetch_page(category, page, sort=sort)
    if data:
        cache_dir.mkdir(parents=True, exist_ok=True)
        with open(cache_path, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False)

    return data


def download_pages(
    category: str,
    out_path: str,
    start_page: int = 1,
    end_page: Optional[int] = None,
    sort: str = "popular",
    force: bool = False,
) -> tuple[Path, int, int]:
    """
    下载阶段：把 [start_page, end_page] 范围内的分页原始数据落盘到缓存目录。
    已存在的分页文件会被跳过（断点续传的核心）。

    参数：
        category:   分类接口名，如 "tag" / "artist"
        out_path:   最终输出 JSON 的路径，用于推导缓存目录
        start_page: 从第几页开始（含），默认 1
        end_page:   最大页码（含）；为 None 时抓到实际总页数为止，超出会自动截断
        sort:       排序方式，默认按热度 popular
        force:      True 时忽略已有缓存，强制重新请求所有页面（覆盖旧缓存文件）

    返回：
        (cache_dir, start_page, actual_end) —— 缓存目录路径，以及实际抓取的页码范围，
        供 merge_cache() 使用
    """
    if start_page < 1:
        raise ValueError("start_page 必须 >= 1")
    if end_page is not None and end_page < start_page:
        raise ValueError("end_page 不能小于 start_page")

    cache_dir = cache_dir_for(out_path)
    print(f"[{category}] 分页缓存目录：{cache_dir}")

    print(f"[{category}] 正在获取第 {start_page} 页以确定总页数...")
    first = fetch_page_cached(category, start_page, cache_dir, sort=sort, force=force)
    if not first:
        print(f"[{category}] 第 {start_page} 页多次重试仍失败，终止抓取。", file=sys.stderr)
        sys.exit(1)

    total_pages = first["num_pages"]
    actual_end = total_pages if end_page is None else min(end_page, total_pages)

    if end_page is not None and end_page > total_pages:
        print(f"[{category}] 提示：指定的 end_page={end_page} 超过实际总页数 {total_pages}，已自动截断。")

    print(f"[{category}] 实际总页数：{total_pages}，本次抓取范围：{start_page} ~ {actual_end}")

    for page in range(start_page + 1, actual_end + 1):
        cache_path = _page_cache_path(cache_dir, page)
        already_cached = (not force) and cache_path.exists()

        print(f"[{category}] 第 {page}/{actual_end} 页...", end="", flush=True)
        data = fetch_page_cached(category, page, cache_dir, sort=sort, force=force)

        if data:
            print(" 已跳过（命中本地缓存）。" if already_cached else " 完成。")
        else:
            print(f" 已达最大重试次数，跳过第 {page} 页（保留缺口，下次可续传重试）。",
                  file=sys.stderr)

        # 只有真正发了网络请求才需要限速；读缓存不用等待
        if not already_cached:
            time.sleep(REQUEST_INTERVAL_SEC)

    return cache_dir, start_page, actual_end


def merge_cache(cache_dir: Path, start_page: int, end_page: int) -> list[dict]:
    """
    合并阶段：读取缓存目录下 [start_page, end_page] 范围内的分页文件，
    按页码顺序合并、解析并去重。

    范围之外、之前遗留的缓存文件不会被读取（但也不会被删除，留作以后复用）。
    范围内缺失的分页文件（多次重试仍失败的页）会被跳过并给出提示。
    """
    items: list[dict] = []
    missing_pages: list[int] = []

    for page in range(start_page, end_page + 1):
        cache_path = _page_cache_path(cache_dir, page)
        if not cache_path.exists():
            missing_pages.append(page)
            continue
        try:
            with open(cache_path, "r", encoding="utf-8") as f:
                data = json.load(f)
        except (json.JSONDecodeError, OSError) as e:
            print(f"跳过损坏的缓存文件 {cache_path}：{e}", file=sys.stderr)
            missing_pages.append(page)
            continue
        items += [parse_item(t) for t in data.get("result", [])]

    if missing_pages:
        print(f"提示：以下页码缺少可用缓存，本次未计入结果：{missing_pages}", file=sys.stderr)
        print("重新运行相同命令即可只补抓这些缺失页（其余页会命中缓存，不会重新请求）。",
              file=sys.stderr)

    return _dedupe(items)


def fetch_range_resumable(
    category: str,
    out_path: str,
    start_page: int = 1,
    end_page: Optional[int] = None,
    sort: str = "popular",
    force: bool = False,
    keep_cache: bool = True,
) -> list[dict]:
    """
    支持断点续传的完整抓取流程：下载（带缓存/续传） + 合并/去重。

    参数：
        category, start_page, end_page, sort: 含义同 fetch_range
        out_path:   最终输出 JSON 路径，用于推导缓存目录（如 "nhentai_tags.json" -> "nhentai_tags/"）
        force:      True 时忽略已有缓存，强制重新请求所有页面
        keep_cache: False 时在合并完成后删除整个分页缓存目录；
                    默认 True，保留缓存目录，方便以后扩大范围续抓或核对原始数据

    返回：
        去重后的条目列表，结构同 fetch_range
    """
    cache_dir, actual_start, actual_end = download_pages(
        category, out_path, start_page=start_page, end_page=end_page, sort=sort, force=force,
    )

    items = merge_cache(cache_dir, actual_start, actual_end)

    if not keep_cache:
        shutil.rmtree(cache_dir, ignore_errors=True)
        print(f"[{category}] 已清理分页缓存目录：{cache_dir}")

    return items


def fetch_range(
    category: str,
    start_page: int = 1,
    end_page: Optional[int] = None,
    sort: str = "popular",
) -> list[dict]:
    """
    抓取指定分类下 [start_page, end_page] 范围内的所有页面，去重后返回。

    这是纯内存版本，不落盘、不支持断点续传 —— 适合快速看看数据、抓小范围页面。
    需要断点续传时改用 fetch_range_resumable()。

    参数：
        category:   分类接口名，如 "tag" / "artist"
        start_page: 从第几页开始抓取（含），默认 1
        end_page:   最大抓取到第几页（含）。
                    为 None 时，自动抓到 API 返回的实际总页数（num_pages）为止。
                    若指定的值超过实际总页数，会自动截断到实际总页数。
        sort:       排序方式，默认按热度 popular

    返回：
        [{"id", "type", "name", "slug", "url", "count", "description"}, ...]
        按首次出现顺序排列，已按 slug 去重
    """
    if start_page < 1:
        raise ValueError("start_page 必须 >= 1")
    if end_page is not None and end_page < start_page:
        raise ValueError("end_page 不能小于 start_page")

    print(f"[{category}] 正在获取第 {start_page} 页以确定总页数...")
    first = fetch_page(category, start_page, sort=sort)
    if not first:
        print(f"[{category}] 第 {start_page} 页多次重试仍失败，终止抓取。", file=sys.stderr)
        sys.exit(1)

    total_pages = first["num_pages"]
    actual_end = total_pages if end_page is None else min(end_page, total_pages)

    if end_page is not None and end_page > total_pages:
        print(f"[{category}] 提示：指定的 end_page={end_page} 超过实际总页数 {total_pages}，已自动截断。")

    print(f"[{category}] 实际总页数：{total_pages}，本次抓取范围：{start_page} ~ {actual_end}")

    items: list[dict] = [parse_item(t) for t in first["result"]]

    for page in range(start_page + 1, actual_end + 1):
        print(f"[{category}] 正在获取第 {page}/{actual_end} 页...", end="", flush=True)
        data = fetch_page(category, page, sort=sort)

        if data:
            items += [parse_item(t) for t in data["result"]]
            print(" 完成。")
        else:
            print(f" 已达最大重试次数，跳过第 {page} 页。", file=sys.stderr)

        time.sleep(REQUEST_INTERVAL_SEC)

    return _dedupe(items)


def _dedupe(items: list[dict]) -> list[dict]:
    """按 slug 字段去重，保留首次出现的项，维持原有顺序。"""
    seen = set()
    unique_items = []
    for item in items:
        if item["slug"] not in seen:
            seen.add(item["slug"])
            unique_items.append(item)
    return unique_items


def build_output(field: str, label: str, items: list[dict]) -> dict:
    """把去重后的列表包装成最终输出的 JSON 结构。"""
    return {
        "field": field,
        "label": label,
        "items": items,
    }


def save_json(field: str, label: str, items: list[dict], path: str) -> None:
    """把列表写入 JSON 文件。"""
    output = build_output(field, label, items)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(output, f, ensure_ascii=False, indent=2)
    print(f"已保存 {len(items)} 个唯一{label}到 {path}")


def run_cli(category: str, field: str, label: str, default_out: str) -> None:
    """
    通用命令行入口，供各分类脚本的 `if __name__ == "__main__"` 调用。

    各分类脚本只需要传入自己的 category / field / label / 默认输出文件名即可，
    无需重复写 argparse 逻辑。

    默认走支持断点续传的抓取流程：每页原始数据先落盘到 <输出文件名去掉扩展名>/ 目录，
    再统一合并去重。中途网络中断，直接重新运行相同命令即可跳过已下载的页面。
    """
    parser = argparse.ArgumentParser(description=f"抓取 nhentai 的 {category}（{label}）分类数据")
    parser.add_argument("--start-page", type=int, default=1, help="起始页码（含），默认 1")
    parser.add_argument("--end-page", type=int, default=None,
                         help="最大页码（含）。不指定则抓到实际总页数为止")
    parser.add_argument("--out", default=default_out, help=f"输出 JSON 文件路径，默认 {default_out}")
    parser.add_argument("--sort", default="popular", help="排序方式，默认 popular")
    parser.add_argument("--force-refetch", action="store_true",
                         help="忽略本地分页缓存，强制重新请求所有页面（覆盖旧缓存文件）")
    parser.add_argument("--clean-cache", action="store_true",
                         help="合并完成后删除分页缓存目录（默认保留，方便以后续抓或核对原始数据）")
    args = parser.parse_args()

    items = fetch_range_resumable(
        category,
        args.out,
        start_page=args.start_page,
        end_page=args.end_page,
        sort=args.sort,
        force=args.force_refetch,
        keep_cache=not args.clean_cache,
    )
    save_json(field, label, items, args.out)
