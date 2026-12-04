import { useEffect } from 'react';
import { ADDRESSES, CHAIN_ID, CHAIN_NAME, NATIVE_SYMBOL } from '../config.js';

// Public integration surface, modelled on genius.fun/docs/integrate: whatever a wallet, aggregator
// or market-data provider needs to list, price and trade launches, with no API and no key.
const CONTRACTS = [
  ['Factory (venue)', ADDRESSES.factory],
  ['Launch deployer', ADDRESSES.launchDeployer],
  ['Graduation executor', ADDRESSES.graduationExecutor],
  ['Router', ADDRESSES.router],
  ['Fee escrow', ADDRESSES.feeEscrow],
  ['Locker', ADDRESSES.locker],
  ['Buyback vault', ADDRESSES.buybackVault],
  ['Pool hook (Infinity)', ADDRESSES.hook],
  ['PoolManager (PancakeSwap)', ADDRESSES.poolManager],
];

const EXAMPLE = {
  token: '0x9A1bd58aA96A4d679D158B5d8e714F73C045c89d',
  curve: '0x2C1D73a7c59dE35585ba645169cFA274A8Ed782A',
  pool: '0x20D1ec91443b767E371C256d8499157f6641B425',
};

export default function Integrate() {
  useEffect(() => {
    document.title = 'crypto_junkie · integrate';
  }, []);

  return (
    <article className="docs">
      <h1>Integrate crypto_junkie</h1>
      <p className="lead">
        Everything a wallet, aggregator or market-data provider needs to list, price and trade launches on{' '}
        {CHAIN_NAME} ({CHAIN_ID}). No REST API, no WebSocket and no API key: the events and view functions below are the
        whole supported surface, straight from the deployed contracts.
      </p>

      <h2>Contracts</h2>
      <ul>
        {CONTRACTS.filter(([, address]) => address).map(([label, address]) => (
          <li key={label}>
            {label} — <code>{address}</code>
          </li>
        ))}
      </ul>
      <p>All contracts are verified on the block explorer and covered by GPL-2.0-or-later notices.</p>

      <h2>1. Discovering a launch</h2>
      <p>
        Each launch deploys a token and its own bonding curve. The factory announces both, once per token:
      </p>
      <pre className="formula">
        {`event TokenLaunched(address indexed token, address indexed curve, address indexed deployer,
                    address pairToken, uint256 launchConfigId, uint256 graduationThreshold);`}
      </pre>
      <p>
        <strong>The curve address is the pair.</strong> It is the contract that holds reserves, quotes prices and emits
        trades; it does not change for the life of the launch. There is no pool address to resolve until graduation.
        `pairToken` is the quote asset — the zero address for native {NATIVE_SYMBOL}, otherwise an ERC20.
      </p>

      <h2>2. Pricing the curve</h2>
      <pre className="formula">
        {`function getReserves() external view returns (uint256 quoteReserve, uint256 tokenReserve);
function realQuoteReserve() external view returns (uint256);
function tokenReserve() external view returns (uint256);`}
      </pre>
      <p>
        <code>getReserves()</code> returns the tradeable reserves: the virtual opening reserve plus real{' '}
        {NATIVE_SYMBOL} collected, minus fees and creator tax already charged but not yet swept. Price is constant
        product on those reserves:
      </p>
      <pre className="formula">price (quote per token) = quoteReserve / tokenReserve</pre>
      <p>
        Use <code>getReserves()</code>, not the contract's token balances — balances include unswept fees and would
        overstate liquidity and understate price.
      </p>

      <h2>3. Trades</h2>
      <pre className="formula">
        {`event CurveBuy(address indexed buyer, address indexed recipient, uint256 quoteIn, uint256 tokensOut, uint256 fee, uint256 tax);
event CurveSell(address indexed seller, address indexed recipient, uint256 tokensIn, uint256 quoteOut, uint256 fee, uint256 tax);`}
      </pre>
      <p>
        Fee and tax are reported separately because they fund different parties: the fee splits across protocol,
        buyback and creator, while the tax is paid to the creator in full. Volume is{' '}
        <code>quoteIn + quoteOut</code>, not a token balance delta.
      </p>

      <h2>4. Graduation</h2>
      <pre className="formula">
        {`event CurveCompleted(address recipient, uint256 quoteOut, uint256 tokenOut);                    // curve
event PoolGraduated(address indexed token, uint256 positionId, uint256 tokenAmount, uint256 pairTokenAmount); // factory`}
      </pre>
      <p>
        When raised quote reaches <code>graduationThreshold</code> the curve stops quoting and liquidity moves to a
        PancakeSwap Infinity pool, with the position locked in the launchpad's locker. Infinity pools are{' '}
        <code>PoolId</code>-keyed entries inside the PoolManager singleton rather than separate contracts, so an
        integration that only enumerates per-pool contracts will not see post-graduation liquidity — treat the curve as
        the pair until <code>PoolGraduated</code>, then switch to the Infinity pool.
      </p>

      <h2>Live example</h2>
      <ul>
        <li>
          Token — <code>{EXAMPLE.token}</code> (Crypto Junkie, JUNKIE)
        </li>
        <li>
          Curve (pair) — <code>{EXAMPLE.curve}</code>
        </li>
        <li>
          PancakeSwap V3 pool — <code>{EXAMPLE.pool}</code> (JUNKIE/WBNB, 0.25%), a companion venue opened at the
          curve price because V3 coverage is broader than Infinity's
        </li>
        <li>
          Token page — <a href={`#/token/${EXAMPLE.token}`}>/token/{EXAMPLE.token}</a>
        </li>
        <li>
          Metadata — <a href={`/api/token/${EXAMPLE.token}`}>/api/token/{EXAMPLE.token}</a> (name, symbol, logo, curve)
        </li>
        <li>
          Token list — <a href="/api/tokenlist">/api/tokenlist</a> (a Uniswap Token List of every launch, logos
          included, rebuilt from the factory's own events)
        </li>
      </ul>

      <h2>Notes</h2>
      <ul>
        <li>
          Curve fees ({NATIVE_SYMBOL} launches: 0.5%) and the launch-window snipe tax are charged on top of the trade and
          excluded from the reserves quoted above.
        </li>
        <li>Launches are permissionless; nothing off-chain gates a token's existence.</li>
        <li>
          Each launch freezes its own economics when created, so a configuration change by the operator cannot alter an
          existing launch.
        </li>
        <li>
          Full spec, including event signatures and the submission text sent to market-data providers:{' '}
          <code>listings/cmc-dex/integration.md</code>
        </li>
      </ul>
    </article>
  );
}
