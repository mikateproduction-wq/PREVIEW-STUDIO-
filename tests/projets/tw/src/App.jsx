import React,{useState} from 'react';import './index.css';export default function App(){const [n,s]=useState(0);return <button className='btn' onClick={()=>s(n+1)}>TW-{n}</button>}
