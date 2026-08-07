import re, json

data = json.load(open('sections_raw.json'))

def dedent(text):
    lines = text.split('\n')
    # find min indent of non-blank lines
    indents = [len(l) - len(l.lstrip(' ')) for l in lines if l.strip()]
    m = min(indents) if indents else 0
    return '\n'.join(l[m:] if len(l) >= m else l for l in lines)

def parse_element(name, text):
    """Parse a config-element block into structured data."""
    text = dedent(text)
    result = {"name": name, "type": "element", "description": "", "parameters": [],
              "path": "", "path_text": "", "notes": [], "raw": text}

    # split into top-level sections by known headers occurring at col 0
    # known section headers: Parameters / Path / Notes(handled inline) / ACLI Instructions / Example
    section_re = re.compile(r'^(Parameters|Path|Notes?|ACLI Instructions|Example|Element Description)\s*$', re.M)
    parts = []
    last = 0
    last_label = "Description"
    for m in section_re.finditer(text):
        parts.append((last_label, text[last:m.start()]))
        last_label = m.group(1)
        last = m.end()
    parts.append((last_label, text[last:]))

    desc_chunk = parts[0][1].strip()
    result["description"] = re.sub(r'\n{2,}', '\n\n', desc_chunk).strip()

    param_chunk = ""
    path_chunk = ""
    for label, chunk in parts[1:]:
        if label == "Parameters":
            param_chunk += chunk
        elif label == "Path":
            path_chunk += chunk

    # Parse "Path" section
    def clean_path(p):
        if not p:
            return p
        p = re.sub(r'^full path from the topmost (?:ACLI )?prompt is:?\s*', '', p, flags=re.I)
        p = re.sub(r'([a-z])-\s+([a-z])', r'\1-\2', p)
        p = p.replace('configure-terminal', 'configure terminal')
        # cut at stray trailing narrative/duplication
        for marker in [' Note ', ' This is a multiple', ' This is a single', '. configure terminal']:
            idx = p.find(marker)
            if idx != -1:
                p = p[:idx]
        p = p.strip().strip('.').strip()
        # drop bogus leading segments not part of the real ACLI tree
        segs = [s.strip() for s in p.split('>')]
        segs = [s for s in segs if s.lower() not in ('quit',)]
        return ' > '.join(segs)

    if path_chunk.strip():
        pt = path_chunk.strip()
        result["path_text"] = pt
        path_found = False
        m = re.search(r'topmost\s+(?:ACLI\s+)?prompt\s+is:?\s*(.+?)\.?\s*(?:\n\s*\n|$)', pt, re.S)
        if m:
            raw_path = m.group(1)
            raw_path = re.sub(r'\s+', ' ', raw_path)
            steps = re.split(r'\s*,\s*(?:and then\s+|then\s+)?|\s+and then\s+|\s+then\s+|\s*>\s*', raw_path)
            steps = [s.strip().strip('.').strip() for s in steps if s.strip()]
            if len(steps) == 1 and ' ' in steps[0]:
                s0 = steps[0]
                if s0.lower().startswith('configure terminal '):
                    rest_s = s0[len('configure terminal '):]
                    steps = ['configure terminal'] + rest_s.split()
                else:
                    steps = s0.split()
            result["path"] = clean_path(" > ".join(steps))
            path_found = True
        if not path_found:
            m = re.search(r'full path is\s*(.+?)\.?\s*(?:\n\s*\n|$)', pt, re.S)
            if m:
                raw_path = re.sub(r'\s+', ' ', m.group(1))
                steps = re.split(r'\s*,\s*(?:and then\s+|then\s+)?|\s+and then\s+|\s+then\s+|\s*>\s*', raw_path)
                steps = [s.strip().strip('.').strip() for s in steps if s.strip()]
                result["path"] = clean_path(" > ".join(steps))
                path_found = True
        if not path_found:
            # try to reconstruct from an example ACLI transcript embedded in the Path text,
            # e.g. "ADMINSEC(configure)# security" / "ADMINSEC(security)# authentication"
            cmds = re.findall(r'^\s*\S+\(([\w\-]+)\)#\s+(\S[^\n]*)$', pt, re.M)
            if cmds:
                steps = []
                for ctx, typed in cmds:
                    typed = typed.strip()
                    if typed.lower() in ('configure terminal', 'conf term', 'configure'):
                        continue
                    steps.append(typed.split()[0])
                if steps:
                    result["path"] = clean_path(" > ".join(steps))
                    path_found = True

    # Parse parameters: each parameter is a paragraph starting with a bare
    # "param-name" line (no leading indentation issues after dedent -> col 0),
    # followed by description text, optionally followed by bullet lines
    # "• Default: X" / "• Values: Y"
    if param_chunk.strip():
        lines = param_chunk.split('\n')
        # A parameter name line: short line (<=40 chars), no period at end typically,
        # not starting with '•', not 'Note', next non-blank line is a description (longer, or bullet)
        i = 0
        n = len(lines)
        current = None
        params = []
        def is_param_name(line, nxt):
            s = line.strip()
            if not s:
                return False
            if s.startswith('•') or s.startswith('–') or s.startswith('-'):
                return False
            if s in ('Note', 'Notes'):
                return False
            if len(s) > 45:
                return False
            if s.endswith('.') or s.endswith(':'):
                return False
            if ' ' in s and not re.match(r'^[a-zA-Z0-9][a-zA-Z0-9 \-\_\.]*$', s):
                return False
            # must look like an identifier: lowercase, hyphens, maybe spaces (rare)
            if not re.match(r'^[a-zA-Z][a-zA-Z0-9_\-]*(\s[a-zA-Z0-9_\-]+)?$', s):
                return False
            return True

        buf_desc = []
        while i < n:
            line = lines[i]
            s = line.strip()
            nxt = lines[i+1] if i+1 < n else ''
            if is_param_name(line, nxt) and (i == 0 or lines[i-1].strip() == '' or lines[i-1].strip().startswith('•')):
                # start new parameter
                if current:
                    current['description'] = ' '.join(current['description']).strip()
                    current['description'] = re.sub(r'\s+', ' ', current['description'])
                    params.append(current)
                current = {"name": s, "description": [], "default": None, "values": None}
                i += 1
                continue
            if current is None:
                i += 1
                continue
            if s.startswith('•'):
                sc = s.lstrip('•').strip()
                if sc.lower().startswith('default:'):
                    current['default'] = sc.split(':', 1)[1].strip()
                elif sc.lower().startswith('values:'):
                    current['values'] = sc.split(':', 1)[1].strip()
                else:
                    current['description'].append(sc)
            elif s == 'Note' or s == 'Notes':
                pass
            else:
                if s:
                    current['description'].append(s)
            i += 1
        if current:
            current['description'] = ' '.join(current['description']).strip()
            current['description'] = re.sub(r'\s+', ' ', current['description'])
            params.append(current)
        # clean description whitespace
        for p in params:
            pass
        result["parameters"] = params

    return result


def parse_command(name, text):
    text = dedent(text)
    result = {"name": name, "type": "command", "description": "", "syntax": "", "arguments": [],
              "example": "", "notes": "", "raw": text}
    section_re = re.compile(r'^(Syntax|Arguments|Example|Notes?|Release|Admin Security Entitlement Required)\s*$', re.M)
    parts = []
    last = 0
    last_label = "Description"
    for m in section_re.finditer(text):
        parts.append((last_label, text[last:m.start()]))
        last_label = m.group(1)
        last = m.end()
    parts.append((last_label, text[last:]))

    result["description"] = re.sub(r'\n{2,}', '\n\n', parts[0][1].strip()).strip()

    for label, chunk in parts[1:]:
        chunk = chunk.strip('\n')
        if label == "Syntax":
            result["syntax"] = chunk.strip()
        elif label == "Example":
            result["example"] = chunk.strip()
        elif label == "Arguments":
            # parse bullet/line items similarly: name line then description
            args = []
            # normalize: join wrapped lines first, split into paragraphs by blank line
            norm = re.sub(r'\n(?!\n)', ' ', chunk)  # join single newlines within a paragraph
            norm = re.sub(r' +', ' ', norm)
            paras = [p.strip() for p in norm.split('\n') if p.strip()]
            for p in paras:
                m = re.match(r'^([a-zA-Z0-9][a-zA-Z0-9_\-<> ]{0,40}?)\s+[\u2014\u2013\-]\s+(.*)$', p)
                if m:
                    args.append({"name": m.group(1).strip(), "description": m.group(2).strip()})
                else:
                    if args:
                        args[-1]["description"] = (args[-1]["description"] + ' ' + p).strip()
                    else:
                        args.append({"name": "", "description": p})
            result["arguments"] = args
        else:
            result["notes"] = (result["notes"] + '\n' + chunk).strip()
    return result


out = {"elements": {}, "commands": {}}

for chkey in ['ch4', 'ch5']:
    for name, text in data[chkey].items():
        if text is None:
            continue
        out["elements"][name] = parse_element(name, text)

for chkey in ['ch2', 'ch3']:
    for name, text in data[chkey].items():
        if text is None:
            continue
        out["commands"][name] = parse_command(name, text)

json.dump(out, open('acli_db.json', 'w'), indent=1)
print("elements:", len(out["elements"]))
print("commands:", len(out["commands"]))

# quick sanity prints
print(json.dumps(out["elements"]["realm-config"], indent=1)[:2500])
