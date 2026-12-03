"""Lecture minimale d'un fichier .xlsx (bibliothèque standard) : lignes d'une feuille en listes de textes."""
import re, zipfile
import xml.etree.ElementTree as ET

NS = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
RNS = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id"


def _col(ref):
    n = 0
    for ch in re.match(r"[A-Z]+", ref).group(0):
        n = n * 26 + ord(ch) - 64
    return n - 1


def feuilles(chemin):
    """Noms des feuilles -> chemin interne."""
    z = zipfile.ZipFile(chemin)
    wb = ET.fromstring(z.read("xl/workbook.xml"))
    rels = ET.fromstring(z.read("xl/_rels/workbook.xml.rels"))
    cible = {r.get("Id"): r.get("Target") for r in rels}
    out = {}
    for s in wb.find("m:sheets", NS):
        t = cible[s.get(RNS)].lstrip("/")
        out[s.get("name")] = t if t.startswith("xl/") else "xl/" + t
    return out


def lignes(chemin, feuille=None):
    z = zipfile.ZipFile(chemin)
    partages = []
    if "xl/sharedStrings.xml" in z.namelist():
        for si in ET.fromstring(z.read("xl/sharedStrings.xml")).findall("m:si", NS):
            partages.append("".join(t.text or "" for t in si.iter("{%s}t" % NS["m"])))
    fs = feuilles(chemin)
    nom = fs[feuille] if feuille else next(iter(fs.values()))
    for _, el in ET.iterparse(z.open(nom)):
        if el.tag != "{%s}row" % NS["m"]:
            continue
        ligne = []
        for c in el.findall("m:c", NS):
            i = _col(c.get("r"))
            while len(ligne) < i:
                ligne.append("")
            v = c.find("m:v", NS)
            t = c.get("t")
            if t == "s" and v is not None:
                ligne.append(partages[int(v.text)])
            elif t == "inlineStr":
                ligne.append("".join(x.text or "" for x in c.iter("{%s}t" % NS["m"])))
            else:
                ligne.append(v.text if v is not None else "")
        el.clear()
        yield ligne
