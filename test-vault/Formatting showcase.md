---
title: Formatting showcase
tags:
  - study
  - physics/atoms
aliases:
  - Showcase
date: 2026-12-04
rating: 4
done: false
---
# Formatting showcase

Plain paragraph with **bold**, *italic*, ***bold italic***, ~~strikethrough~~, ==highlight==, `inline code`, and a footnote.[^1]

Underscores: __bold__ and _italic_ inside a sentence, and snake_case_word stays plain.

## Links

- Wikilink: [[Morning session]]
- Wikilink with alias: [[Morning session|the morning talk]]
- Heading link: [[Morning session#Questions]]
- Block link: [[Morning session#^key-result]]
- Same-note heading: [[#Tables]]
- Missing note: [[Note that does not exist]]
- Markdown link: [Calibration](Projects/Calibration%20sketch.md)
- External: [Obsidian](https://obsidian.md) and a bare URL https://example.com/path
- Tags: #study #physics/atoms #todo

## Embeds

![[Blue square.png]]

![[Blue square.png|60]]

![[Calibration sketch]]

![[Morning session#Questions]]

## Lists

1. First
2. Second
   1. Nested ordered
   2. Another
3. Third

- Bullet
  - Nested bullet
    - Deeper
* Star bullet
+ Plus bullet

- [ ] Open task
- [x] Done task
  - [ ] Nested task
- [/] In progress (custom status)

## Quotes and callouts

> A plain blockquote
> over two lines.

> [!note]
> A note callout with **bold** text.

> [!warning] Custom title
> Warning body.

> [!tip]- Folded tip
> Hidden until opened.

> [!question]+ Open question
> Expanded by default.

## Tables

| Left | Center | Right |
| :--- | :----: | ----: |
| a    | $x^2$  | 1.0   |
| [[Morning session]] | **b** | 22 |

## Math

Inline $E = mc^2$ and $\Delta \nu / \nu$.

$$
\hat H = \frac{\hat p^2}{2m} + \frac{1}{2} m \omega^2 \hat x^2
$$

## Code

```python
def hello(name):
    return f"Hello {name}"  # comment
```

```
plain fence
```

    indented code block

## Other

%% This is an Obsidian comment and should not render %%

Inline %%hidden%% comment.

<span style="color: red">Inline HTML</span> and <kbd>Ctrl</kbd>.

---

Escaped \*not italic\* and a literal \[\[not a link\]\].

Line one  
line two after a hard break.

A key result paragraph. ^key-result-local

```mermaid
graph LR
  A --> B
```

[^1]: The footnote text.
