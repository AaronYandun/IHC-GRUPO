import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { detectColumns, fieldForHeader, normalizeHeader } from "./columns.js";
import { cellToString, ImportFileError, parseCsv, readTabular, type Tabular } from "./tabular.js";
import { buildTemplate } from "./template.js";
import { analyzeGuests, type ExistingGuest } from "./validate.js";
import { HEADERS, makeXlsx, sample } from "./test-helpers.js";

/** Atajo: arma un Tabular con encabezado en la fila 1 y filas numeradas desde 2. */
function tab(...rows: string[][]): Tabular {
  return {
    sheetName: "Invitados",
    rows: [HEADERS, ...rows].map((cells, i) => ({ rowNumber: i + 1, cells })),
  };
}
const analyze = (t: Tabular, existing: ExistingGuest[] = []) => analyzeGuests(t, existing);

describe("encabezados", () => {
  it("normaliza tildes, mayúsculas, paréntesis y signos", () => {
    expect(normalizeHeader("Correo (opcional)")).toBe("correo");
    expect(normalizeHeader("  TELÉFONO ")).toBe("telefono");
    expect(normalizeHeader("Número de pases")).toBe("numero de pases");
    expect(normalizeHeader("N° de pases")).toBe("n de pases");
    expect(normalizeHeader("E-mail")).toBe("e mail");
  });

  it.each([
    ["Nombres", "firstName"],
    ["nombre", "firstName"],
    ["Apellidos", "lastName"],
    ["Correo electrónico", "email"],
    ["Email", "email"],
    ["Celular", "phone"],
    ["Teléfono (opcional)", "phone"],
    ["Número de pases", "passes"],
    ["Pases", "passes"],
    ["Nro. de pases", "passes"],
  ])("reconoce %j como %s", (header, field) => {
    expect(fieldForHeader(header)).toBe(field);
  });

  it("ignora columnas desconocidas y exige las obligatorias", () => {
    expect(fieldForHeader("Observaciones")).toBeNull();
    expect(detectColumns(["Nombres", "Apellidos"])).toBeNull();
    expect(detectColumns(["Extra", "Pases", "Apellidos", "Nombres"])).toEqual({ passes: 1, lastName: 2, firstName: 3 });
  });
});

describe("cellToString", () => {
  it("convierte todos los tipos de celda de Excel", () => {
    expect(cellToString(null)).toBe("");
    expect(cellToString(undefined)).toBe("");
    expect(cellToString("texto")).toBe("texto");
    expect(cellToString(3)).toBe("3");
    expect(cellToString(true)).toBe("true");
    expect(cellToString({ richText: [{ text: "Ma" }, { text: "ría" }] })).toBe("María");
    expect(cellToString({ formula: "A1&B1", result: "calculado" })).toBe("calculado");
    expect(cellToString({ text: "ana@correo.test", hyperlink: "mailto:ana@correo.test" })).toBe("ana@correo.test");
    expect(cellToString({ error: "#N/A" })).toBe("#N/A");
  });
});

describe("CSV", () => {
  it("lee comas, comillas, comillas escapadas, saltos de línea y CRLF", () => {
    const text = 'a,b,c\r\n"uno, dos","di ""hola""","x\ny"\r\nfin,,\r\n';
    expect(parseCsv(text)).toEqual([
      ["a", "b", "c"],
      ["uno, dos", 'di "hola"', "x\ny"],
      ["fin", "", ""],
    ]);
  });

  it("detecta el punto y coma que usa Excel en español", () => {
    expect(parseCsv("Nombres;Apellidos;Número de pases\nAna;Ejemplo;2")).toEqual([
      ["Nombres", "Apellidos", "Número de pases"],
      ["Ana", "Ejemplo", "2"],
    ]);
  });

  it("lee un CSV UTF-8 con BOM", async () => {
    const buf = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from("Nombres,Apellidos,Pases\nMaría,Peña,1", "utf8")]);
    const t = await readTabular(buf, "lista.csv");
    expect(t.rows[0]!.cells[0]).toBe("Nombres");
    expect(t.rows[1]!.cells).toEqual(["María", "Peña", "1"]);
  });

  it("lee un CSV en ANSI (Windows-1252) guardado por Excel sin UTF-8", async () => {
    const buf = Buffer.from("Nombres;Apellidos;Pases\nMar\xeda;Pe\xf1a;1", "latin1");
    const t = await readTabular(buf, "lista.CSV");
    expect(t.rows[1]!.cells).toEqual(["María", "Peña", "1"]);
  });

  it("rechaza un CSV con datos binarios", async () => {
    await expect(readTabular(Buffer.from([0x41, 0x00, 0x42]), "x.csv")).rejects.toThrow(ImportFileError);
  });
});

describe("readTabular (xlsx)", () => {
  it("lee las filas con su número real de fila de Excel", async () => {
    const t = await readTabular(await makeXlsx(sample(["Ana", "Ejemplo", "", "", 2])), "lista.xlsx");
    expect(t.sheetName).toBe("Invitados");
    expect(t.rows.map((r) => r.rowNumber)).toEqual([1, 2]);
    expect(t.rows[1]!.cells.slice(0, 5)).toEqual(["Ana", "Ejemplo", "", "", "2"]);
  });

  it("lee correos escritos como hipervínculo, fórmulas y texto enriquecido", async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Invitados");
    ws.addRow(HEADERS);
    ws.addRow([{ richText: [{ text: "Ma" }, { text: "ría" }] }, "Ejemplo", { text: "ana@correo.test", hyperlink: "mailto:ana@correo.test" }, "", { formula: "1+1", result: 2 }]);
    const t = await readTabular(Buffer.from(await wb.xlsx.writeBuffer()), "lista.xlsx");
    expect(t.rows[1]!.cells.slice(0, 5)).toEqual(["María", "Ejemplo", "ana@correo.test", "", "2"]);
  });

  it("usa la hoja «Invitados» aunque no sea la primera", async () => {
    const wb = new ExcelJS.Workbook();
    wb.addWorksheet("Instrucciones").addRow(["texto"]);
    const ws = wb.addWorksheet("invitados");
    ws.addRow(HEADERS);
    ws.addRow(["Ana", "Ejemplo", "", "", 1]);
    const t = await readTabular(Buffer.from(await wb.xlsx.writeBuffer()), "lista.xlsx");
    expect(t.sheetName).toBe("invitados");
    expect(t.rows).toHaveLength(2);
  });

  it("rechaza extensiones no admitidas (.xls, .txt, .pdf)", async () => {
    for (const name of ["lista.xls", "lista.txt", "lista.pdf", "lista"]) {
      await expect(readTabular(Buffer.from("x"), name)).rejects.toThrow(/Formato no admitido/);
    }
  });

  it("no se fía de la extensión: un texto llamado .xlsx se rechaza", async () => {
    await expect(readTabular(Buffer.from("Nombres,Apellidos\nAna,Ejemplo"), "falso.xlsx")).rejects.toThrow(/no es un Excel/);
  });

  it("rechaza un ZIP dañado que dice ser .xlsx", async () => {
    const roto = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from("basura que no es un zip valido")]);
    await expect(readTabular(roto, "roto.xlsx")).rejects.toThrow(/No se pudo leer/);
  });
});

describe("analyzeGuests: filas válidas", () => {
  it("acepta filas correctas y normaliza los datos", () => {
    const { report, valid } = analyze(
      tab(["  María   Fernanda ", "Ejemplo", "MARIA@Correo.Test ", "099 000 0001", "2"], ["Juan", "Ejemplo Dos", "", "", "1"]),
    );
    expect(report).toMatchObject({ totalRows: 2, validRows: 2, invalidRows: 0, totalPasses: 3, issues: [] });
    expect(valid[0]).toEqual({ row: 2, firstName: "María Fernanda", lastName: "Ejemplo", email: "maria@correo.test", phone: "099 000 0001", passes: 2 });
    expect(valid[1]).toMatchObject({ email: null, phone: null, passes: 1 });
  });

  it("encuentra el encabezado aunque haya filas de título antes", () => {
    const t: Tabular = {
      sheetName: "x",
      rows: [
        { rowNumber: 1, cells: ["Lista del evento"] },
        { rowNumber: 2, cells: [] },
        { rowNumber: 3, cells: HEADERS },
        { rowNumber: 4, cells: ["Ana", "Ejemplo", "", "", "1"] },
      ],
    };
    const { report, valid } = analyze(t);
    expect(report.validRows).toBe(1);
    expect(valid[0]!.row).toBe(4); // el número de fila es el de Excel
  });

  it("falla con un mensaje claro si faltan columnas obligatorias", () => {
    const t: Tabular = { sheetName: "x", rows: [{ rowNumber: 1, cells: ["Nombres", "Correo"] }] };
    expect(() => analyze(t)).toThrow(/Nombres, Apellidos y Número de pases/);
    expect(() => analyze({ sheetName: "x", rows: [] })).toThrow(ImportFileError);
  });
});

describe("analyzeGuests: errores por fila y columna (HU-06)", () => {
  const issuesOf = (...cells: string[]) => analyze(tab(cells)).report.issues;

  it("una fila totalmente vacía no es un error: se trata como fila vacía", () => {
    expect(issuesOf("", "", "", "", "")).toEqual([]);
    expect(analyze(tab(["", "", "", "", ""])).report.totalRows).toBe(0);
  });

  it("una fila con datos parciales señala cada campo faltante", () => {
    expect(issuesOf("Ana", "", "", "", "")).toEqual([
      { row: 2, column: "Apellidos", message: "Este dato es obligatorio" },
      { row: 2, column: "Número de pases", message: "Este dato es obligatorio" },
    ]);
  });

  it.each([
    ["0", "Debe ser mayor que 0"],
    ["-1", "Debe ser mayor que 0"],
    ["2.5", "Debe ser un número entero"],
    ["dos", "Debe ser un número entero"],
    ["1e3", "Debe ser un número entero"],
    ["101", "El máximo es 100"],
  ])("rechaza %j pases", (passes, message) => {
    const issues = issuesOf("Ana", "Ejemplo", "", "", passes);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ row: 2, column: "Número de pases" });
    expect(issues[0]!.message).toContain(message);
  });

  it.each(["1", "100", " 3 "])("acepta %j pases", (passes) => {
    expect(analyze(tab(["Ana", "Ejemplo", "", "", passes])).report.validRows).toBe(1);
  });

  it.each(["sin-arroba", "a@", "@b.com", "a b@c.com", "ana@@correo.test"])("rechaza el correo %j", (email) => {
    expect(issuesOf("Ana", "Ejemplo", email, "", "1")).toEqual([
      { row: 2, column: "Correo", message: "El correo no es válido (ejemplo: nombre@dominio.com)" },
    ]);
  });

  it.each(["abc", "123", "1234567890123456", "09x0000001"])("rechaza el teléfono %j", (phone) => {
    expect(issuesOf("Ana", "Ejemplo", "", phone, "1")[0]).toMatchObject({ column: "Teléfono" });
  });

  it.each(["0990000001", "+593 99 000 0001", "(02) 255-5555"])("acepta el teléfono %j", (phone) => {
    expect(analyze(tab(["Ana", "Ejemplo", "", phone, "1"])).report.validRows).toBe(1);
  });

  it("rechaza nombres demasiado largos o con caracteres de control", () => {
    expect(issuesOf("x".repeat(81), "Ejemplo", "", "", "1")[0]).toMatchObject({ column: "Nombres", message: "Máximo 80 caracteres" });
    expect(issuesOf("Ana\u0007", "Ejemplo", "", "", "1")[0]).toMatchObject({ column: "Nombres" });
  });

  it("junta varios errores de una misma fila", () => {
    const issues = issuesOf("Ana", "Ejemplo", "mal", "abc", "0");
    expect(issues.map((i) => i.column)).toEqual(["Correo", "Teléfono", "Número de pases"]);
  });

  it("cuenta las filas con error, no los errores", () => {
    const { report } = analyze(
      tab(["Ana", "Ejemplo", "mal", "abc", "0"], ["Luis", "Ejemplo", "", "", "1"], ["Eva", "", "", "", "x"]),
    );
    expect(report).toMatchObject({ totalRows: 3, validRows: 1, invalidRows: 2 });
  });

  it("al importar solo cuenta pases de las filas válidas", () => {
    const { report } = analyze(tab(["Ana", "Ejemplo", "", "", "5"], ["Luis", "Ejemplo", "", "", "0"]));
    expect(report.totalPasses).toBe(5);
  });
});

describe("analyzeGuests: duplicados", () => {
  it("detecta el mismo correo en dos filas, sin importar mayúsculas", () => {
    const { report, valid } = analyze(
      tab(["Ana", "Uno", "ana@correo.test", "", "1"], ["Luis", "Dos", "ANA@correo.test", "", "1"]),
    );
    expect(valid.map((v) => v.row)).toEqual([2]);
    expect(report.issues).toEqual([{ row: 3, column: "Correo", message: "Correo repetido: ya aparece en la fila 2" }]);
  });

  it("detecta la misma persona (nombres, apellidos y teléfono) sin importar tildes ni mayúsculas", () => {
    const { report } = analyze(
      tab(["María", "Peña", "", "0990000001", "1"], ["MARIA", "pena", "", "099 000 0001", "2"]),
    );
    expect(report.issues).toEqual([{ row: 3, column: "Nombres y apellidos", message: "Invitado repetido: ya aparece en la fila 2" }]);
  });

  it("dos personas sin datos de contacto y con el mismo nombre se consideran repetidas", () => {
    expect(analyze(tab(["Ana", "Uno", "", "", "1"], ["Ana", "Uno", "", "", "1"])).report.invalidRows).toBe(1);
  });

  it("el mismo nombre con distinto teléfono o correo distinto son personas distintas", () => {
    const { report } = analyze(
      tab(["Ana", "Uno", "", "0990000001", "1"], ["Ana", "Uno", "", "0990000002", "1"], ["Ana", "Uno", "otra@correo.test", "0990000003", "1"]),
    );
    expect(report).toMatchObject({ validRows: 3, invalidRows: 0 });
  });

  it("detecta duplicados contra los invitados que el evento ya tiene", () => {
    const existing: ExistingGuest[] = [
      { firstName: "Ana", lastName: "Uno", email: "ana@correo.test", phone: null },
      { firstName: "Luis", lastName: "Dos", email: null, phone: "0990000009" },
    ];
    const { report } = analyze(
      tab(["Otra", "Persona", "ana@correo.test", "", "1"], ["luis", "DOS", "", "099-000-0009", "1"], ["Nueva", "Persona", "", "", "1"]),
      existing,
    );
    expect(report.issues).toEqual([
      { row: 2, column: "Correo", message: "Este correo ya está registrado en el evento" },
      { row: 3, column: "Nombres y apellidos", message: "Este invitado ya está registrado en el evento" },
    ]);
    expect(report.validRows).toBe(1);
  });

  it("una fila con otros errores no reserva su correo: la siguiente válida sí entra", () => {
    const { report } = analyze(tab(["Ana", "Uno", "ana@correo.test", "", "0"], ["Ana", "Uno", "ana@correo.test", "", "1"]));
    expect(report).toMatchObject({ validRows: 1, invalidRows: 1 });
  });
});

describe("analyzeGuests: filas vacías, vista previa y límites", () => {
  it("reporta las filas vacías entre datos y no las cuenta como errores", () => {
    const t = tab(["Ana", "Uno", "", "", "1"], ["", "", "", "", ""], ["Luis", "Dos", "", "", "1"], ["", "", "", "", ""]);
    const { report } = analyze(t);
    expect(report.emptyRows).toEqual([3]); // la fila 5 está al final: es ruido normal de Excel
    expect(report).toMatchObject({ totalRows: 2, validRows: 2, invalidRows: 0 });
  });

  it("la vista previa muestra como máximo 50 filas y marca cuáles son válidas", () => {
    const rows = Array.from({ length: 60 }, (_, i) => [`Nombre${i}`, "Ejemplo", "", "", i === 1 ? "0" : "1"]);
    const { report } = analyze(tab(...rows));
    expect(report.preview).toHaveLength(50);
    expect(report.preview[0]).toMatchObject({ row: 2, ok: true });
    expect(report.preview[1]).toMatchObject({ row: 3, ok: false, passes: "0" });
    expect(report.totalRows).toBe(60);
  });

  it("recorta la lista de problemas a 500 pero conserva el conteo exacto", () => {
    const rows = Array.from({ length: 700 }, (_, i) => [`Nombre${i}`, "Ejemplo", "", "", "0"]);
    const { report } = analyze(tab(...rows));
    expect(report.invalidRows).toBe(700);
    expect(report.issues).toHaveLength(500);
    expect(report.issuesTruncated).toBe(true);
  });
});

describe("plantilla de Excel (HU-04)", () => {
  it("es un .xlsx válido con las columnas pedidas y una hoja de instrucciones", async () => {
    const buffer = await buildTemplate();
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as unknown as ArrayBuffer);
    expect(wb.worksheets.map((s) => s.name)).toEqual(["Invitados", "Instrucciones"]);
    const headers = wb.getWorksheet("Invitados")!.getRow(1).values as string[];
    expect(headers.slice(1)).toEqual(["Nombres", "Apellidos", "Correo (opcional)", "Teléfono (opcional)", "Número de pases"]);
  });

  it("la hoja de invitados viene vacía (los ejemplos están solo en las instrucciones)", async () => {
    const t = await readTabular(await buildTemplate(), "plantilla-invitados.xlsx");
    const { report } = analyze(t);
    expect(t.sheetName).toBe("Invitados");
    expect(report).toMatchObject({ totalRows: 0, validRows: 0, invalidRows: 0 });
  });

  it("el teléfono es de tipo texto y los pases tienen validación de número entero", async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await buildTemplate()) as unknown as ArrayBuffer);
    const ws = wb.getWorksheet("Invitados")!;
    expect(ws.getCell("D2").numFmt).toBe("@");
    expect(ws.getCell("E2").dataValidation).toMatchObject({ type: "whole", operator: "between", formulae: [1, 100] });
  });

  it("lo que se llena en la plantilla se lee bien", async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await buildTemplate()) as unknown as ArrayBuffer);
    const ws = wb.getWorksheet("Invitados")!;
    ws.getCell("A2").value = "Ana";
    ws.getCell("B2").value = "Ejemplo";
    ws.getCell("D2").value = "0990000001";
    ws.getCell("E2").value = 3;
    const { report, valid } = analyze(await readTabular(Buffer.from(await wb.xlsx.writeBuffer()), "x.xlsx"));
    expect(report.validRows).toBe(1);
    expect(valid[0]).toMatchObject({ firstName: "Ana", phone: "0990000001", passes: 3 });
  });
});
