import re, json, sys

with open('full_text.txt', encoding='utf-8') as f:
    lines = f.readlines()

TOTAL = len(lines)

def strip_page_junk(block_lines):
    """Remove page header/footer/pagebreak junk lines from a block."""
    out = []
    skip_next_chapter_line = False
    i = 0
    n = len(block_lines)
    while i < n:
        l = block_lines[i]
        stripped = l.strip()
        if stripped == '\f' or l.startswith('\f'):
            # form feed - strip and also eat following header/footer lines
            l2 = l.lstrip('\f')
            if l2.strip():
                block_lines[i] = l2
                continue
            i += 1
            continue
        if stripped.startswith('ACLI Reference Guide'):
            i += 1
            continue
        if stripped.startswith('G49656-04'):
            i += 1
            continue
        if stripped.startswith('Copyright ©'):
            i += 1
            continue
        if re.match(r'^Chapter \d+$', stripped):
            i += 1
            continue
        out.append(l)
        i += 1
    return out

# ---------- Parse TOC sections ----------
def parse_toc(start, end):
    """Return ordered list of entry names (as they appear, incl '>' hierarchy) from TOC lines."""
    entries = []
    for l in lines[start:end]:
        s = l.rstrip('\n')
        if not s.strip():
            continue
        # TOC lines: whitespace-indented name .... page number (or just name with big gap)
        m = re.match(r'^\s*(.+?)\s{2,}([ivxlc\d]+)\s*$', s)
        if m:
            name = m.group(1).strip()
            if name in ('Contents',):
                continue
            entries.append(name)
    return entries

ch2_commands = parse_toc(142, 225)   # ACLI Commands A-M
ch3_commands = parse_toc(225, 395)   # ACLI Commands N-Z
ch4_elements = parse_toc(395, 509)   # Config Elements A-M
ch5_elements = parse_toc(509, 897)   # Config Elements N-Z

print("ch2 commands:", len(ch2_commands))
print("ch3 commands:", len(ch3_commands))
print("ch4 elements:", len(ch4_elements))
print("ch5 elements:", len(ch5_elements))

json.dump({
    "ch2_commands": ch2_commands,
    "ch3_commands": ch3_commands,
    "ch4_elements": ch4_elements,
    "ch5_elements": ch5_elements,
}, open('toc_raw.json','w'), indent=1)
