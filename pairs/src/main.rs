//! Reads a folder of gzipped Eurostat TSV files on every core and writes the series that run the whole way as one
//! matrix: a row a series, a column a month from January 2015 to September 2026, as little endian f32 (NaN: missing).
//!
//! Usage: pairs FOLDER OUT   writes OUT.f32 and OUT.keys (one "table|dimensions" line a row, in the same order)

use rayon::prelude::*;
use std::{error::Error, fs, io::{BufWriter, Read, Write}, path::Path, time::Instant};

const FIRST_YEAR: i32 = 2015;
const MONTHS: usize = 141;
const MAY_MISS: usize = 3;

struct Table {
    keys: Vec<String>,
    values: Vec<f32>,
    series: usize,
    numbers: usize,
}

/// "2015-01" is column 0. None for a month outside the window, or a year or a quarter.
fn column(header: &str) -> Option<usize> {
    let (year, month) = header.trim().split_once('-')?;
    let (year, month): (i32, i32) = (year.parse().ok()?, month.parse().ok()?);
    if !(1..=12).contains(&month) || !(FIRST_YEAR..=FIRST_YEAR + (MONTHS as i32 - 1) / 12).contains(&year) {
        return None;
    }
    let at = (year - FIRST_YEAR) * 12 + month - 1;
    usize::try_from(at).ok().filter(|&i| i < MONTHS)
}

/// One line: its key, its months, how many of them it has, and how many numbers it holds in all.
fn row<'a>(line: &'a str, columns: &[Option<usize>]) -> (&'a str, [f32; MONTHS], usize, usize) {
    let mut cells = line.split('\t');
    let key = cells.next().unwrap_or("");
    let (mut months, mut have, mut numbers) = ([f32::NAN; MONTHS], 0, 0);
    for (cell, column) in cells.zip(columns) {
        // "12.3 p" is 12.3 with a flag; ":" is missing.
        let Some(value) = cell.split_whitespace().next().and_then(|v| v.parse::<f32>().ok()).filter(|v| v.is_finite()) else { continue };
        numbers += 1;
        if let Some(i) = column {
            if months[*i].is_nan() {
                have += 1;
            }
            months[*i] = value;
        }
    }
    (key, months, have, numbers)
}

fn read(path: &Path) -> Result<Table, String> {
    let fail = |e: std::io::Error| format!("{}: {e}", path.display());
    let mut text = String::new();
    flate2::read::MultiGzDecoder::new(fs::File::open(path).map_err(fail)?).read_to_string(&mut text).map_err(fail)?;
    let code = path.file_stem().unwrap_or_default().to_string_lossy();
    let (head, body) = text.split_once('\n').unwrap_or((&text, ""));
    let columns: Vec<_> = head.split('\t').skip(1).map(column).collect();
    let rows: Vec<_> = body.par_lines().map(|line| row(line, &columns)).collect();
    let mut table = Table { keys: vec![], values: vec![], series: rows.len(), numbers: 0 };
    for (key, months, have, numbers) in rows {
        table.numbers += numbers;
        if have + MAY_MISS >= MONTHS {
            table.keys.push(format!("{code}|{key}"));
            table.values.extend(months);
        }
    }
    Ok(table)
}

fn main() -> Result<(), Box<dyn Error>> {
    let start = Instant::now();
    let args: Vec<String> = std::env::args().collect();
    let [_, folder, out] = args.as_slice() else { return Err("usage: pairs FOLDER OUT".into()) };
    let mut files = fs::read_dir(folder)?.map(|e| Ok((e?.path(), 0))).collect::<Result<Vec<_>, std::io::Error>>()?;
    for (path, size) in &mut files {
        *size = fs::metadata(path)?.len();
    }
    files.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0))); // the largest first, so no core waits on it at the end
    let tables = files.par_iter().map(|(path, _)| read(path)).collect::<Result<Vec<_>, String>>()?;

    let mut keys = BufWriter::new(fs::File::create(format!("{out}.keys"))?);
    let mut matrix = BufWriter::new(fs::File::create(format!("{out}.f32"))?);
    for table in &tables {
        for key in &table.keys {
            writeln!(keys, "{key}")?;
        }
        for value in &table.values {
            matrix.write_all(&value.to_le_bytes())?;
        }
    }
    keys.flush()?;
    matrix.flush()?;
    println!(
        "{} series read, {} numbers parsed, {} whole series kept, {:.1}s",
        tables.iter().map(|t| t.series).sum::<usize>(),
        tables.iter().map(|t| t.numbers).sum::<usize>(),
        tables.iter().map(|t| t.keys.len()).sum::<usize>(),
        start.elapsed().as_secs_f32()
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn calendar_boundaries() {
        assert_eq!(column("2015-01"), Some(0));
        assert_eq!(column("2026-09"), Some(MONTHS - 1));
        for bad in ["2026-10", "2015-13", "2016-00", "2014-12", "2019-Q1"] {
            assert_eq!(column(bad), None);
        }
    }

    #[test]
    fn count_distinct_months_and_ignore_nonfinite_values() {
        let (key, values, have, numbers) = row("id\t12.3 p\t13\t:\tNaN\tinf", &[Some(0), Some(0), Some(1), Some(2), Some(3)]);
        assert_eq!(key, "id");
        assert_eq!(have, 1);
        assert_eq!(numbers, 2);
        assert_eq!(values[0], 13.0);
        assert!(values[1..].iter().all(|v| v.is_nan()));
    }
}
