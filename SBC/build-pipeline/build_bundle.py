import json, re

d = json.load(open('acli_db.json'))
elements = d['elements']
commands = d['commands']

# Apply fallback path for elements where parsing failed. If this element's own
# name has a '>' (it's documented as a sub-element, e.g. "session-agent > rate-constraints"),
# try nesting it under its parent's ALREADY-RESOLVED real path first — this avoids
# accidentally creating a duplicate, wrongly-placed top-level category that collides
# with the real element of the same name elsewhere in the tree. Only fall back to
# placing it directly under the root as a last resort.
unresolved = [name for name, e in elements.items() if not e['path']]
# Process shortest name-chains first so parents resolve before their own children need them
unresolved.sort(key=lambda n: n.count('>'))
for name in unresolved:
    e = elements[name]
    if '>' in name:
        parent_name = name.rsplit('>', 1)[0].strip()
        leaf_name = name.rsplit('>', 1)[1].strip()
        parent_el = elements.get(parent_name)
        if parent_el and parent_el.get('path'):
            e['path'] = parent_el['path'] + " > " + leaf_name
            continue
    e['path'] = "configure terminal > " + name

# Validation/correction pass: for every sub-element (dict key containing '>'),
# verify its resolved path actually ends with its own full name chain. Some
# source text got truncated at a PDF page-wrap (e.g. "...session-agent>" with
# the actual leaf cut off), which silently produced a path pointing at the
# PARENT instead of this element itself. Detect and repair that here rather
# than trusting the raw extraction blindly.
fixed_count = 0
for name, e in elements.items():
    if '>' not in name:
        continue
    own_chain = [s.strip() for s in name.split('>')]
    path_segs = [s.strip() for s in e['path'].split('>') if s.strip() and s.strip() != 'configure terminal']
    if len(path_segs) >= len(own_chain) and path_segs[-len(own_chain):] == own_chain:
        continue  # already correct
    fixed = False
    for k in range(len(own_chain), 0, -1):
        if path_segs[-k:] == own_chain[:k]:
            e['path'] = "configure terminal > " + " > ".join(path_segs + own_chain[k:])
            fixed = True
            break
    if not fixed:
        e['path'] = "configure terminal > " + " > ".join(path_segs + own_chain)
    fixed_count += 1
print("path-suffix corrections applied:", fixed_count)

# Build nested tree. Each element's path = "configure terminal > seg1 > seg2 > ... > leaf"
tree = {"__categories__": {}, "__elements__": {}}

def get_node(root, segs):
    node = root
    for s in segs:
        cat = node["__categories__"].setdefault(s, {"__categories__": {}, "__elements__": {}})
        node = cat
    return node

skipped = 0
for name, e in elements.items():
    segs = [s.strip() for s in e['path'].split('>')]
    if segs and segs[0] == 'configure terminal':
        segs = segs[1:]
    if not segs:
        skipped += 1
        continue
    leaf = segs[-1]
    parent_segs = segs[:-1]
    node = get_node(tree, parent_segs)
    # store element keyed by its leaf display segment (last path component)
    node["__elements__"][leaf] = name  # reference into elements dict

print("skipped (no segs):", skipped)

# Count total nodes for sanity
def count(node):
    c = len(node["__elements__"])
    for child in node["__categories__"].values():
        c += count(child)
    return c

print("total elements placed in tree:", count(tree))
print("total elements in db:", len(elements))

# Trim raw field from parameters output isn't needed; keep raw text for reference/help but
# trim overly large 'raw' duplication where description already captures it (keep raw, it's useful).

bundle = {
    "elements": elements,
    "commands": commands,
    "tree": tree,
    "meta": {
        "title": "Oracle Communications Session Border Controller",
        "subtitle": "ACLI Reference Guide, Release S-Cz10.1.0",
        "source": "G49656-04, June 2026",
        "element_count": len(elements),
        "command_count": len(commands),
    }
}

with open('acli_data.js', 'w', encoding='utf-8') as f:
    f.write("// Auto-generated from Oracle ACLI Reference Guide (G49656-04). Offline data bundle.\n")
    f.write("window.ACLI_DATA = ")
    json.dump(bundle, f, separators=(',', ':'))
    f.write(";\n")

import os
print("acli_data.js size:", os.path.getsize('acli_data.js'), "bytes")
