#!/usr/bin/env python3
"""to_gb.py — write a British-spelling copy of a LaTeX source.

    python3 tools/to_gb.py cv/cv.tex cv/.build/cv-gb.tex

The American .tex in cv/ stays the single source; tools/build_cv.sh calls this
to make the en-GB copy it compiles into assets/*-GB.pdf. The word list is
assets/locale/us-gb.json, the same file the website's en-GB view uses.

Only prose changes. Left exactly as written:
  - control sequences, and the arguments of commands that take names, keys,
    colours, labels or URLs (\\begin, \\end, \\usepackage, \\definecolor,
    \\textcolor's first argument, \\href's target, ...)
  - comments, math ($...$), and anything that looks like a URL, an email
    address or a file name
  - the exceptions in the word list (names and exact paper titles)

One thing besides spelling: links to the CV and résumé PDFs point to their -GB
copies, as they do on the site in en-GB mode.

Standard library only. Prints each replacement made to stderr.
"""
import collections
import json
import re
import sys
from pathlib import Path

MAP_PATH = Path(__file__).resolve().parent.parent / "assets" / "locale" / "us-gb.json"

# How many brace groups after the command are names, not prose. "all" takes
# every group that follows directly. Optional [..] arguments of these commands
# are copied too. Every other command's arguments are treated as prose.
VERBATIM = {
    "documentclass": "all", "usepackage": "all", "RequirePackage": "all",
    "begin": "all", "end": "all",
    "definecolor": "all", "colorlet": "all", "color": 1, "textcolor": 1,
    "pagecolor": 1, "colorbox": 1, "moderncvcolor": 1, "moderncvstyle": 1,
    "moderncvtheme": "all",
    "href": 1, "url": 1, "nolinkurl": 1, "hypertarget": 1, "hyperlink": 1,
    "hypersetup": 1, "homepage": "all", "email": 1, "photo": "all",
    "label": 1, "ref": 1, "eqref": 1, "pageref": 1, "cite": 1, "citep": 1,
    "citet": 1, "input": 1, "include": 1, "includegraphics": 1,
    "newcommand": 1, "renewcommand": 1, "providecommand": 1,
    "newenvironment": 1, "renewenvironment": 1,
    "setlength": "all", "addtolength": "all", "setcounter": "all",
    "geometry": 1, "pagestyle": 1, "thispagestyle": 1,
    "vspace": 1, "hspace": 1, "extracolsep": 1, "rule": "all",
    "fontsize": "all", "linespread": 1,
}

# Anything containing these is a URL, address or file name, not a word.
NOT_PROSE = re.compile(r"://|www\.|@|[A-Za-z0-9]\.[A-Za-z]")

CV_LINKS = re.compile(r"(Sagalpreet-(?:CV|Resume))\.pdf")


class Converter:
    def __init__(self, data):
        self.words = data["words"]
        self.lower_only = set(data.get("lowercase_only", []))
        phrases = sorted(data.get("exceptions", []), key=len, reverse=True)
        self.exc = re.compile(
            "|".join(r"\b" + r"\s+".join(map(re.escape, p.split())) + r"\b" for p in phrases),
            re.IGNORECASE) if phrases else None
        self.made = collections.Counter()

    def word(self, w):
        lower = w.lower()
        gb = self.words.get(lower)
        if gb is None:
            return w
        if w == lower:
            out = gb
        elif lower in self.lower_only:
            return w
        elif w == w.upper():
            out = gb.upper()
        elif w == lower[0].upper() + lower[1:]:
            out = gb[0].upper() + gb[1:]
        else:
            return w
        self.made[f"{w} -> {out}"] += 1
        return out

    def prose(self, s):
        protected = [m.span() for m in self.exc.finditer(s)] if self.exc else []

        def chunk(m):
            text, off = m.group(0), m.start()
            if NOT_PROSE.search(text):
                return text

            def tok(t):
                start = off + t.start()
                end = start + len(t.group(0))
                if any(a < end and start < b for a, b in protected):
                    return t.group(0)
                return self.word(t.group(0))

            return re.sub(r"[A-Za-z]+", tok, text)

        return re.sub(r"\S+", chunk, s)

    def latex(self, src):
        out, buf = [], []
        n, i = len(src), 0

        def flush():
            if buf:
                out.append(self.prose("".join(buf)))
                buf.clear()

        def group(i, open_, close):
            """Index just past the balanced group starting at src[i]."""
            depth = 0
            while i < n:
                c = src[i]
                if c == "\\":
                    i += 2
                    continue
                if c == open_:
                    depth += 1
                elif c == close:
                    depth -= 1
                    if depth == 0:
                        return i + 1
                i += 1
            return n

        while i < n:
            c = src[i]
            if c == "%":                                   # comment
                flush()
                j = src.find("\n", i)
                j = n if j < 0 else j
                out.append(src[i:j])
                i = j
            elif c == "$":                                 # math
                flush()
                delim = "$$" if src.startswith("$$", i) else "$"
                j = i + len(delim)
                while j < n and not src.startswith(delim, j):
                    j += 2 if src[j] == "\\" else 1
                j = min(n, j + len(delim))
                out.append(src[i:j])
                i = j
            elif c == "\\":                                # control sequence
                flush()
                j = i + 1
                if j < n and src[j].isalpha():
                    while j < n and src[j].isalpha():
                        j += 1
                    if j < n and src[j] == "*":
                        j += 1
                else:
                    j += 1
                name = src[i + 1:j].rstrip("*")
                out.append(src[i:j])
                i = j
                want = VERBATIM.get(name)
                if want is not None:
                    taken = 0
                    while i < n and (want == "all" or taken < want):
                        k = i
                        while k < n and src[k] in " \t":
                            k += 1
                        if k < n and src[k] == "[":
                            e = group(k, "[", "]")
                        elif k < n and src[k] == "{":
                            e = group(k, "{", "}")
                            taken += 1
                        else:
                            break
                        out.append(src[i:e])
                        i = e
            else:
                buf.append(c)
                i += 1
        flush()
        return CV_LINKS.sub(r"\1-GB.pdf", "".join(out))


def main(argv):
    if len(argv) != 3:
        sys.exit(__doc__.strip().splitlines()[2].strip())
    data = json.loads(MAP_PATH.read_text(encoding="utf-8"))
    conv = Converter(data)
    src = Path(argv[1]).read_text(encoding="utf-8")
    dst = Path(argv[2])
    dst.parent.mkdir(parents=True, exist_ok=True)
    dst.write_text(conv.latex(src), encoding="utf-8")
    made = ", ".join(f"{k}" + (f" x{v}" if v > 1 else "") for k, v in sorted(conv.made.items()))
    print(f"    en-GB: {made or 'no spelling changes'}", file=sys.stderr)


if __name__ == "__main__":
    main(sys.argv)
