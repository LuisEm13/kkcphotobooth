import { useState } from 'react'
import { createPortal } from 'react-dom'
import { Printer, X } from 'lucide-react'
import { Field, useURL } from './UI'
import { papers } from '../lib/model'
import { useBooth } from '../context'
export default function Print({ file, width, height, close }) {
  const { s, report } = useBooth(),
    url = useURL(file)
  const [size, setSize] = useState(s.paper),
    [orient, setOrient] = useState(s.orientation),
    [w, setW] = useState(4),
    [h, setH] = useState(6),
    [double, setDouble] = useState(s.duplicate && width * 3 === height),
    [copies, setCopies] = useState(1)
  let [pw, ph] = double
    ? [4, 6]
    : size === 'Custom'
      ? [w || 4, h || 6]
      : (papers[size] || [width, height]).map((x) => x / 300)
  if ((orient === 'Landscape' && pw < ph) || (orient === 'Portrait' && ph < pw))
    [pw, ph] = [ph, pw]
  const sheet = (
    <div
      className={'sheet ' + (double && pw > ph ? 'turned' : '')}
      style={{ aspectRatio: pw / ph }}
    >
      {Array.from({ length: double ? 2 : 1 }, (_, i) => (
        <img key={i} src={url} alt="Print preview" />
      ))}
    </div>
  )
  async function print() {
    try {
      if (!window.print) throw Error('Printing unavailable in this browser.')
      await Promise.all(
        [...document.querySelectorAll('.paper img')].map((i) => i.decode()),
      )
      window.print()
    } catch (e) {
      report(e)
    }
  }
  return createPortal(
    <div className="print-modal" data-theme={s.theme}>
      <div className="dialog stack">
        <div className="row justify-between">
          <h3>Print preview</h3>
          <button title="Close" onClick={close}>
            <X />
          </button>
        </div>
        <div
          style={{ width: 'min(100%, ' + (pw / ph) * 38 + 'vh)' }}
          className="mx-auto"
        >
          {sheet}
        </div>
        <div className="print-fields">
          <Field
            label="Paper (inches)"
            options={['Auto', ...Object.keys(papers), 'Custom']}
            value={size}
            onChange={setSize}
            disabled={double}
          />
          <Field
            label="Orientation"
            options={['Auto', 'Portrait', 'Landscape']}
            value={orient}
            onChange={setOrient}
          />
          <Field
            type="number"
            label="Copies"
            min="1"
            max="20"
            value={copies}
            onChange={(v) =>
              setCopies(Math.min(20, Math.max(1, Math.round(v))))
            }
          />
        </div>
        {size === 'Custom' && !double && (
          <div className="print-fields">
            <Field
              type="number"
              label="Width (in)"
              min="1"
              max="40"
              value={w}
              onChange={setW}
            />
            <Field
              type="number"
              label="Height (in)"
              min="1"
              max="40"
              value={h}
              onChange={setH}
            />
          </div>
        )}
        {width * 3 === height && (
          <label>
            <input
              type="checkbox"
              checked={double}
              onChange={(e) => setDouble(e.target.checked)}
            />{' '}
            Two 2 × 6 strips on 4 × 6 paper
          </label>
        )}
        <p>
          Choose {pw} × {ph} inch paper, 100% scale and no margins in the print
          dialog.
        </p>
        <button className="primary" onClick={print}>
          <Printer /> Print Photo
        </button>
      </div>
      <style>
        {'@page {size:' +
          pw +
          'in ' +
          ph +
          'in;margin:0} @media print{.paper .sheet {width:' +
          pw +
          'in;height:' +
          ph +
          'in}}'}
      </style>
      <div className="paper">
        {Array.from({ length: copies }, (_, i) => (
          <div key={i}>{sheet}</div>
        ))}
      </div>
    </div>,
    document.body,
  )
}
