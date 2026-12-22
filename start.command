#!/bin/bash
# Mac 一键启动：双击打开。首次运行会自动创建虚拟环境并安装依赖
cd "$(dirname "$0")" || exit 1

fail() {
    echo
    echo "$1"
    read -n 1 -s -r -p "按任意键关闭"
    echo
    exit 1
}

# 系统自带的 python3 往往太旧，找一个 3.10 以上的
find_python() {
    for p in python3 python3.14 python3.13 python3.12 python3.11 python3.10; do
        if "$p" -c 'import sys; sys.exit(sys.version_info < (3, 10))' >/dev/null 2>&1; then
            echo "$p"
            return
        fi
    done
}

PATH="$PATH:/usr/local/bin:/opt/homebrew/bin"
if ! .venv/bin/python -c "" >/dev/null 2>&1; then
    PY="$(find_python)"
    [ -n "$PY" ] || fail "没找到 Python 3.10 以上的版本。请到 https://www.python.org/downloads/ 下载安装，再双击一次本文件。"
    echo "首次运行，正在创建 Python 虚拟环境..."
    "$PY" -m venv .venv || fail "创建虚拟环境失败，请检查上面的错误信息。"
fi

.venv/bin/python -m pip install -q -r requirements.txt || fail "安装依赖失败，请检查网络和上面的错误信息。"
.venv/bin/python run.py || fail "程序出错退出，请检查上面的错误信息。"
