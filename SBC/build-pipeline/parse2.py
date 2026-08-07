import re, json

with open('full_text.txt', encoding='utf-8') as f:
    raw_lines = f.readlines()

# Fix a rare case where a long flush-left header wraps across a hyphen at a page break
for i in range(len(raw_lines) - 1):
    a, b = raw_lines[i].rstrip('\n'), raw_lines[i+1].rstrip('\n')
    if a and b and a[0] != ' ' and b[0] != ' ' and a.endswith('-') and not a.endswith(' -'):
        combined = a + b
        raw_lines[i] = combined + '\n'
        raw_lines[i+1] = '\n'

toc = json.load(open('toc_raw.json'))

def clean_block(block_lines):
    out = []
    for l in block_lines:
        s = l.rstrip('\n')
        st = s.strip()
        if st == '\f':
            continue
        if st.startswith('\f'):
            st2 = st.lstrip('\f').strip()
            if st2 == '':
                continue
            s = st2
            st = st2
        if st.startswith('ACLI Reference Guide'):
            continue
        if st.startswith('G49656-04'):
            continue
        if st.startswith('Copyright ©') or st.startswith('Copyright'):
            continue
        if re.match(r'^Chapter \d+$', st):
            continue
        # Running headers/footers are right-aligned with large leading whitespace
        # (body content indent is ~22 spaces; running header/footer padding is 50+)
        leading = len(l) - len(l.lstrip(' '))
        if st and leading >= 50 and len(st) <= 90:
            continue
        out.append(s)
    # collapse 3+ blank lines to 1, strip leading/trailing blank
    text = '\n'.join(out)
    text = re.sub(r'\n{3,}', '\n\n', text)
    return text.strip('\n')

def extract_sections(names, body_start, body_end):
    """Find each name's header line index (exact match, ignoring leading spaces) in
    [body_start,body_end) in document order, then slice blocks between them."""
    # search sequentially so duplicate/similar names resolve correctly
    positions = []
    search_from = body_start
    for name in names:
        found = None
        # header line: exact match with NO leading whitespace (true headers are flush-left;
        # running page headers/footers repeat the name but are right-indented)
        for i in range(search_from, body_end):
            if raw_lines[i].rstrip('\n') == name:
                found = i
                break
        if found is None:
            for i in range(body_start, body_end):
                if raw_lines[i].rstrip('\n') == name:
                    found = i
                    break
        positions.append(found)
        if found is not None:
            search_from = found + 1
    sections = {}
    for idx, name in enumerate(names):
        start = positions[idx]
        if start is None:
            sections[name] = None
            continue
        # end = next found position, or body_end
        end = body_end
        for j in range(idx+1, len(names)):
            if positions[j] is not None:
                end = positions[j]
                break
        block = raw_lines[start+1:end]  # skip header line itself
        # drop stray running-header/footer repeats of this element's own name
        block = [l for l in block if l.strip() != name]
        leaf = name.split('>')[-1].strip()
        if leaf != name:
            block = [l for l in block if l.strip() != leaf]
        sections[name] = clean_block(block)
    return sections, positions

# Body boundaries (0-indexed line numbers from earlier grep, which were 1-indexed -> subtract 1)
ch2_body_start = 3123 - 1   # 'cli' etc start area; will search from chapter body start instead
# Better: find chapter body starts precisely by locating the big header lines
def find_line(pattern, start=0):
    for i in range(start, len(raw_lines)):
        if raw_lines[i].strip() == pattern:
            return i
    return None

ch2_start = find_line('ACLI Commands A-M')
ch3_start = find_line('ACLI Commands N-Z', ch2_start+1)
ch4_start = find_line('ACLI Configuration Elements A-M', ch3_start+1)
ch5_start = find_line('ACLI Configuration Elements N-Z', ch4_start+1)
doc_end = len(raw_lines)

print('chapter starts:', ch2_start, ch3_start, ch4_start, ch5_start, doc_end)

ch2_sections, ch2_pos = extract_sections(toc['ch2_commands'], ch2_start+1, ch3_start)
ch3_sections, ch3_pos = extract_sections(toc['ch3_commands'], ch3_start+1, ch4_start)
ch4_sections, ch4_pos = extract_sections(toc['ch4_elements'], ch4_start+1, ch5_start)
ch5_sections, ch5_pos = extract_sections(toc['ch5_elements'], ch5_start+1, doc_end)

def report_missing(name, sections):
    missing = [k for k,v in sections.items() if v is None]
    print(f"{name}: {len(sections)-len(missing)}/{len(sections)} found, missing={missing[:20]}")

report_missing('ch2', ch2_sections)
report_missing('ch3', ch3_sections)
report_missing('ch4', ch4_sections)
report_missing('ch5', ch5_sections)

json.dump({
    'ch2': ch2_sections, 'ch3': ch3_sections, 'ch4': ch4_sections, 'ch5': ch5_sections
}, open('sections_raw.json','w'), indent=1)
print("done")
