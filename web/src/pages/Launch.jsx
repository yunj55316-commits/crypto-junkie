import { useEffect, useMemo, useState } from 'react';
import { isAddress, parseEventLogs, zeroAddress } from 'viem';
import { NATIVE_SYMBOL } from '../config.js';
import { launchToken, loadExpectedEconomics, randomSalt } from '../lib/actions.js';
import { publicClient } from '../lib/client.js';
import { BPS, quoteBuy } from '../lib/curve.js';
import { errorMessage, fmtBnb, fmtBps, fmtTokens, parseAmount } from '../lib/format.js';
import { abis } from '../abis/index.js';
import { TokenAvatar } from '../components/common.jsx';
import { useLaunchpad, useToast, useWallet } from '../state.jsx';
import { useRoute } from '../router.jsx';

const LIMITS = { name: 64, symbol: 16, logo: 512, description: 2048, social: 256 };
const SOCIALS = ['website', 'twitter', 'telegram', 'discord', 'farcaster'];

const initialForm = () => ({
  name: '',
  symbol: '',
  logo: '',
  description: '',
  website: '',
  twitter: '',
  telegram: '',
  discord: '',
  farcaster: '',
  creatorFeeRecipient: '',
  creatorTaxPct: '0',
  buybackEnabled: false,
  toFoundation: false,
  firstBuy: '',
  exemptSelf: true,
});

const byteLength = (text) => new TextEncoder().encode(text).length;

export default function Launch() {
  const { factory, refresh, registerLaunch } = useLaunchpad();
  const { wallet, txContext } = useWallet();
  const { push } = useToast();
  const { navigate } = useRoute();
  const [form, setForm] = useState(initialForm);
  const [pending, setPending] = useState(false);
  const [logoUpload, setLogoUpload] = useState({ busy: false, error: '' });

  useEffect(() => {
    document.title = 'crypto_junkie · launch';
  }, []);

  const config = factory?.config;
  const maxCreatorTaxBps = factory?.maxCreatorTaxBps ?? 0n;

  const preview = useMemo(() => {
    if (!config || !form.firstBuy) return null;
    const supply = config.supply;
    const sellable = (supply * config.graduationThreshold) / (config.phantomQuote + config.graduationThreshold);
    const creatorTaxBps = BigInt(Math.round(Number(form.creatorTaxPct || 0) * 100));
    return quoteBuy({
      quoteIn: parseAmount(form.firstBuy),
      quoteReserve: config.phantomQuote,
      tokenReserve: supply,
      sellable,
      feeBps: config.curveFeeBps,
      creatorTaxBps,
      // The launcher and the creator fee recipient are exempt from the anti-snipe tax.
      snipeBps: 0n,
    });
  }, [config, form.firstBuy, form.creatorTaxPct]);

  const errors = useMemo(() => {
    const out = {};
    if (byteLength(form.name) === 0) out.name = 'Required';
    if (byteLength(form.name) > LIMITS.name) out.name = `At most ${LIMITS.name} bytes`;
    if (byteLength(form.symbol) === 0) out.symbol = 'Required';
    if (byteLength(form.symbol) > LIMITS.symbol) out.symbol = `At most ${LIMITS.symbol} bytes`;
    if (byteLength(form.logo) > LIMITS.logo) out.logo = `At most ${LIMITS.logo} bytes`;
    if (byteLength(form.description) > LIMITS.description) out.description = `At most ${LIMITS.description} bytes`;
    for (const key of SOCIALS) {
      if (byteLength(form[key]) > LIMITS.social) out[key] = `At most ${LIMITS.social} bytes`;
    }
    if (form.creatorFeeRecipient && !isAddress(form.creatorFeeRecipient)) out.creatorFeeRecipient = 'Not an address';
    const creatorTaxBps = Math.round(Number(form.creatorTaxPct || 0) * 100);
    if (!Number.isFinite(creatorTaxBps) || creatorTaxBps < 0 || BigInt(creatorTaxBps) > maxCreatorTaxBps) {
      out.creatorTaxPct = `0 to ${Number(maxCreatorTaxBps) / 100}%`;
    }
    return out;
  }, [form, maxCreatorTaxBps]);

  const update = (key) => (event) => {
    const value = event.target.type === 'checkbox' ? event.target.checked : event.target.value;
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  // Pins the chosen image to IPFS through /api/upload, which holds the Pinata JWT server-side,
  // and drops the public gateway URL into the logo field. That URL is ~70 bytes, well under the
  // 512-byte cap the launch deployer enforces.
  async function uploadLogo(file) {
    if (!file) return;
    setLogoUpload({ busy: true, error: '' });
    try {
      const response = await fetch('/api/upload', {
        method: 'POST',
        headers: { 'content-type': file.type || 'application/octet-stream' },
        body: file,
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || `Upload failed (${response.status})`);
      setForm((prev) => ({ ...prev, logo: data.url }));
      setLogoUpload({ busy: false, error: '' });
    } catch (err) {
      setLogoUpload({ busy: false, error: err.message || 'Upload failed' });
    }
  }

  async function submit(event) {
    event.preventDefault();
    if (!txContext || !factory || Object.keys(errors).length > 0) return;
    setPending(true);
    try {
      const expectedEconomics = await loadExpectedEconomics(publicClient, txContext.addresses, 0n, zeroAddress);
      const firstBuy = parseAmount(form.firstBuy);
      const params = {
        name: form.name,
        symbol: form.symbol.toUpperCase(),
        logo: form.logo,
        description: form.description,
        socials: {
          twitter: form.twitter,
          telegram: form.telegram,
          discord: form.discord,
          website: form.website,
          farcaster: form.farcaster,
        },
        creatorFeeRecipient: form.creatorFeeRecipient || zeroAddress,
        creatorTaxBps: Math.round(Number(form.creatorTaxPct || 0) * 100),
        buybackEnabled: form.buybackEnabled,
        expectedEconomics,
        salt: randomSalt(),
      };
      const exemptions = form.exemptSelf && wallet.address ? [wallet.address] : [];
      const receipt = await launchToken(txContext, {
        params,
        configId: 0n,
        firstBuy,
        minTokensOut: preview ? (preview.tokensOut * (BPS - 100n)) / BPS : 0n,
        toFoundation: factory.foundationEnabled && form.toFoundation,
        exemptions,
        launchFee: factory.launchFee,
      });
      const [event] = parseEventLogs({ abi: abis.CryptoJunkieLaunchFactory, eventName: 'TokenLaunched', logs: receipt.logs });
      push(`${form.name} is live.`, 'success');
      if (!event) {
        navigate('/');
        return;
      }
      registerLaunch({
        token: event.args.token,
        curve: event.args.curve,
        deployer: event.args.deployer,
        pairToken: event.args.pairToken,
        configId: event.args.launchConfigId,
        graduationThreshold: event.args.graduationThreshold,
        blockNumber: event.blockNumber,
        transactionHash: event.transactionHash,
        logIndex: event.logIndex,
      });
      await refresh();
      navigate(`/token/${event.args.token}`);
    } catch (err) {
      push(errorMessage(err), 'error');
    } finally {
      setPending(false);
    }
  }

  if (!factory) return <div className="empty">Loading launch settings…</div>;

  const paused = !factory.launchEnabled || !config?.enabled;
  const firstBuyWei = parseAmount(form.firstBuy);

  return (
    <form className="launch" onSubmit={submit}>
      <div className="card">
        <h2>Launch a token</h2>
        <p className="muted small">
          Supply {fmtTokens(config?.supply, 18, 0)} tokens. The curve starts at {fmtBnb(config?.phantomQuote, 0)}{' '}
          {NATIVE_SYMBOL} of virtual liquidity and graduates at {fmtBnb(config?.graduationThreshold, 0)} {NATIVE_SYMBOL}.
          Launch fee {fmtBnb(factory.launchFee, 3)} {NATIVE_SYMBOL}.
        </p>

        <div className="two">
          <label className="field">
            <span className="field-label">Name</span>
            <input value={form.name} onChange={update('name')} maxLength={64} placeholder="Crypto Junkie" />
            {errors.name ? <span className="error small">{errors.name}</span> : null}
          </label>
          <label className="field">
            <span className="field-label">Symbol</span>
            <input value={form.symbol} onChange={update('symbol')} maxLength={16} placeholder="JUNKIE" />
            {errors.symbol ? <span className="error small">{errors.symbol}</span> : null}
          </label>
        </div>

        <label className="field">
          <span className="field-label">Description</span>
          <textarea value={form.description} onChange={update('description')} rows={3} placeholder="What is this token?" />
          {errors.description ? <span className="error small">{errors.description}</span> : null}
        </label>

        <div className="field">
          <span className="field-label">Logo</span>
          <div
            className="logo-pick"
            onDragOver={(event) => event.preventDefault()}
            onDrop={(event) => {
              event.preventDefault();
              uploadLogo(event.dataTransfer.files?.[0]);
            }}
          >
            <TokenAvatar token={form.symbol} logo={form.logo} symbol={form.symbol || '?'} size={56} />
            <div className="grow">
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={(event) => uploadLogo(event.target.files?.[0])}
              />
              <p className="muted small">
                {logoUpload.busy
                  ? 'Pinning the image to IPFS…'
                  : 'PNG, JPEG or WebP up to 2 MB. Drop a file here or choose one; it is pinned to IPFS and the gateway URL is stored on chain. A square PNG (256×256 or 512×512) is what CMC and Trust Wallet prefer.'}
              </p>
              {logoUpload.error ? <span className="error small">{logoUpload.error}</span> : null}
            </div>
          </div>
          <input value={form.logo} onChange={update('logo')} placeholder="https://…/logo.png (or upload above)" />
          {errors.logo ? <span className="error small">{errors.logo}</span> : null}
        </div>

        <div className="two">
          {SOCIALS.map((key) => (
            <label className="field" key={key}>
              <span className="field-label">{key}</span>
              <input value={form[key]} onChange={update(key)} placeholder="https://" />
              {errors[key] ? <span className="error small">{errors[key]}</span> : null}
            </label>
          ))}
        </div>
      </div>

      <div className="card">
        <h3>Economics</h3>
        <div className="two">
          <label className="field">
            <span className="field-label">Creator fee recipient (optional)</span>
            <input value={form.creatorFeeRecipient} onChange={update('creatorFeeRecipient')} placeholder="0x… (defaults to you)" />
            {errors.creatorFeeRecipient ? <span className="error small">{errors.creatorFeeRecipient}</span> : null}
          </label>
          <label className="field">
            <span className="field-label">Creator tax on every trade (%)</span>
            <input inputMode="decimal" value={form.creatorTaxPct} onChange={update('creatorTaxPct')} />
            {errors.creatorTaxPct ? <span className="error small">{errors.creatorTaxPct}</span> : null}
          </label>
        </div>
        <label className="check">
          <input type="checkbox" checked={form.buybackEnabled} onChange={update('buybackEnabled')} />
          <span>
            Buy back and lock: part of every trade buys the token on the open market and locks it in a five-year vest.
          </span>
        </label>
        {factory.foundationEnabled ? (
          <label className="check">
            <input type="checkbox" checked={form.toFoundation} onChange={update('toFoundation')} />
            <span>Foundation launch: trading fees go to the Foundation vault instead of the platform split.</span>
          </label>
        ) : null}
      </div>

      <div className="card">
        <h3>First buy (optional)</h3>
        <p className="muted small">
          Bought in the same transaction as the launch, before anyone else can trade. You and your fee recipient are
          exempt from the anti-snipe tax, which otherwise starts at {fmtBps(factory.snipeTaxStartBps)} and decays to zero
          over {factory.snipeTaxSeconds.toString()} seconds.
        </p>
        <label className="field">
          <span className="field-label">{NATIVE_SYMBOL} to buy with</span>
          <input inputMode="decimal" value={form.firstBuy} onChange={update('firstBuy')} placeholder="0.0" />
        </label>
        {preview && firstBuyWei > 0n ? (
          <div className="quote">
            <div className="row">
              <span>You receive</span>
              <strong>
                {fmtTokens(preview.tokensOut, 18)} {form.symbol.toUpperCase() || 'tokens'}
              </strong>
            </div>
            <div className="row muted small">
              <span>Trade fee</span>
              <span>
                {fmtBnb(preview.fee + preview.tax)} {NATIVE_SYMBOL}
              </span>
            </div>
            {preview.refund > 0n ? (
              <div className="row muted small">
                <span>Refund</span>
                <span>
                  {fmtBnb(preview.refund)} {NATIVE_SYMBOL}
                </span>
              </div>
            ) : null}
            <div className="row">
              <span>Total to send</span>
              <strong>
                {fmtBnb(factory.launchFee + preview.spent)} {NATIVE_SYMBOL}
              </strong>
            </div>
          </div>
        ) : null}
        <label className="check">
          <input type="checkbox" checked={form.exemptSelf} onChange={update('exemptSelf')} />
          <span>Also exempt my wallet from the anti-snipe tax after launch (for extra bundle wallets, use a contract).</span>
        </label>
      </div>

      {paused ? <div className="notice">Launches are paused by the owner right now.</div> : null}

      <button className="btn primary block" type="submit" disabled={!txContext || pending || paused || Object.keys(errors).length > 0}>
        {pending ? 'Confirm in wallet…' : !txContext ? 'Connect a wallet' : 'Launch now'}
      </button>
    </form>
  );
}
