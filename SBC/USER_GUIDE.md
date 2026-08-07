# How to Use the Oracle SBC ACLI Simulator

A quick-start guide to the offline simulator built from your ACLI Reference Guide.

---

## 1. Launching it

- Unzip `acli-simulator.zip`.
- Double-click `index.html`. It opens in your default browser.
- No install, no internet connection, no server needed — everything (including the
  data) is bundled into the files.

---

## 2. Logging in

The terminal starts at a `login:` prompt. This is a simulator, so **any username
and password work** — type anything and press Enter twice.

```
login: admin
password: ********
```

---

## 3. Getting into configuration mode

Just like the real device:

```
ORACLE> enable                    (moves you to privileged mode)
ORACLE# configure terminal        (moves you into config mode)
ORACLE(configure)#
```

---

## 4. Navigating the config tree

From `ORACLE(configure)#`, you can:

- Type a **category** name to go deeper into the menu, e.g.:
  ```
  ORACLE(configure)# media-manager
  ORACLE(media-manager)#
  ```
- Type an **element** name directly to start configuring it, e.g.:
  ```
  ORACLE(media-manager)# realm-config
  Creating new realm-config instance. Type parameters, then "done" to save.
  ORACLE(realm-config)#
  ```

Don't know where something lives? Use the **sidebar** on the left — click the
"Config Tree" tab and browse, or click "Search" and type a keyword. Clicking any
element in the sidebar jumps the terminal straight to it.

---

## 5. Setting parameters on an element

Once inside an element (prompt shows the element name in parentheses):

| Command | What it does |
|---|---|
| `<parameter-name> <value>` | Sets that field, e.g. `addr-prefix 192.168.1.0/24` |
| `show` | Shows every parameter, with your set values or the documented defaults |
| `no <parameter-name>` | Clears a field back to its default |
| `done` | Saves this instance and returns to the parent menu |
| `exit` | Leaves without saving |
| `?` | Lists all valid parameters for this element |

Example:
```
ORACLE(realm-config)# identifier public
ORACLE(realm-config)# addr-prefix 0.0.0.0
ORACLE(realm-config)# mm-in-realm enabled
ORACLE(realm-config)# show
   ... prints every parameter and its value ...
ORACLE(realm-config)# done
realm-config saved.
ORACLE(media-manager)#
```

---

## 6. Checking what you've configured

From anywhere, run:
```
show running-config
```
This lists every element instance you've saved with `done` during this session.

> Note: nothing persists between browser sessions — refreshing the page resets
> the simulator. It's meant for practicing syntax and exploring the config tree,
> not as a real device's config store.

---

## 7. Looking up documentation (works anywhere, anytime)

You don't have to be "inside" something to read about it:

```
help realm-config
help show version
```

This prints the full documentation entry — description, parameters, defaults,
valid values, syntax, arguments, and examples — exactly as extracted from the
reference guide.

You can also just use the **sidebar search tab** to find anything by keyword
across both commands and elements.

---

## 8. Running top-level commands

Standard ACLI commands work outside configuration mode, e.g.:
```
ORACLE# show version
ORACLE# save-config
```
These print the command's documented syntax, arguments, and example, clearly
labeled as **reference output** — this is a documentation simulator, not a
live device, so it won't show real system state.

---

## 9. Handy shortcuts

- **Tab** — auto-completes or lists valid options at your current prompt.
- **?** — same idea, explicit help listing.
- **guide** — replays this walkthrough inside the terminal itself.
- **clear** — clears the screen.
- **exit** (repeated) — backs out one level at a time, eventually logging you out.

---

## 10. Quick reference: mode ladder

```
login:  →  ORACLE>  →  ORACLE#  →  ORACLE(configure)#  →  ORACLE(<element>)#
 (login)   (exec)      (enable)    (configure terminal)    (type element name)
```

---

## What's under the hood

If you're curious how it works or want to regenerate it from an updated PDF,
see `build-pipeline/` in the zip — it contains the Python scripts that parsed
the original PDF into `acli_db_structured.json` (plain JSON) /
`acli_data.js` (the same data, wrapped for the browser to load directly).
