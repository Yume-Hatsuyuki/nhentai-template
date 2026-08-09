"""
category.py — 抓取 nhentai 的 category（类型）分类数据

两种用法：

1) 作为脚本直接运行：
    python category.py
    python category.py --start-page 1 --end-page 5 --out categorys.json

2) 作为包导入，自己控制流程：
    from category import fetch_range, save_json

    items = fetch_range(start_page=1, end_page=5)
    save_json(items, "nhentai_categorys.json")
"""

from __future__ import annotations

from typing import Optional

try:
    from . import common          # 作为包的一部分被 import 时
except ImportError:
    import common                 # 直接 `python category.py` 运行时

# ---------------- 本分类的配置 ----------------
CATEGORY = "category"     # API 路径里的分类名：/api/v2/categorys/{CATEGORY}
FIELD = "category"        # 输出 JSON 里的 field 字段
LABEL = "类型"         # 输出 JSON 里的 label 字段（中文名）
DEFAULT_OUT = "nhentai_categorys.json"
# -----------------------------------------------


def fetch_range(
    start_page: int = 1,
    end_page: Optional[int] = None,
    sort: str = "popular",
) -> list[dict]:
    """抓取 category 分类下指定页码范围的数据（纯内存，不支持续传），去重后返回。"""
    return common.fetch_range(CATEGORY, start_page=start_page, end_page=end_page, sort=sort)


def fetch_range_resumable(
    out: str = DEFAULT_OUT,
    start_page: int = 1,
    end_page: Optional[int] = None,
    sort: str = "popular",
    force: bool = False,
    keep_cache: bool = True,
) -> list[dict]:
    """
    支持断点续传的抓取：每页先落盘缓存到 <out 去掉扩展名>/ 目录，再合并去重。
    网络中断后重新调用同样的参数即可跳过已下载的页面。
    """
    return common.fetch_range_resumable(
        CATEGORY, out,
        start_page=start_page, end_page=end_page, sort=sort,
        force=force, keep_cache=keep_cache,
    )


def save_json(items: list[dict], path: str = DEFAULT_OUT) -> None:
    """把类型列表写入 JSON 文件。"""
    common.save_json(FIELD, LABEL, items, path)


if __name__ == "__main__":
    common.run_cli(CATEGORY, FIELD, LABEL, DEFAULT_OUT)
