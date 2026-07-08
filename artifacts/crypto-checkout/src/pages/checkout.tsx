import React, { useState, useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  useCreateLinkToken,
  useCreateCheckoutSession,
  useGetTransferStatus,
  useGetCheckoutPortfolio,
  useGetReturnToken,
  useStoreReturnToken,
  useClearReturnToken,
  getGetTransferStatusQueryKey,
  getGetReturnTokenQueryKey,
} from "@workspace/api-client-react";
import type { PortfolioResult } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Loader2, Zap, CheckCircle2, XCircle, ExternalLink, RotateCcw } from "lucide-react";
import aj1Image from "@assets/generated_images/aj1-kids.jpg";

// Representative balances shown for manual selection when smart routing is
// disabled. This is a sandbox demo, so these are illustrative only — Mesh
// still determines the actual funding source once the account is connected.
const MANUAL_BALANCE_OPTIONS = [
  { value: "USDC", label: "USDC — USD Coin" },
  { value: "USDT", label: "USDT — Tether" },
  { value: "ETH", label: "ETH — Ethereum" },
  { value: "BTC", label: "BTC — Bitcoin" },
];

type FlowState =
  | { type: "idle" }
  | { type: "minting" }
  | { type: "connecting"; transactionId: string; linkToken: string; issuedAt: string }
  | { type: "pending"; transactionId: string }
  | { type: "portfolio"; transactionId: string; result: PortfolioResult }
  | { type: "fetching_portfolio"; transactionId: string }
  | { type: "error"; error: string };

export default function CheckoutFlow() {
  const [state, setState] = useState<FlowState>({ type: "idle" });
  const [showExitReminder, setShowExitReminder] = useState(false);
  const sessionStartedRef = React.useRef(false);
  const [enableSmartRouting, setEnableSmartRouting] = useState(true);
  const [selectedAsset, setSelectedAsset] = useState<string | undefined>(undefined);

  const queryClient = useQueryClient();
  const createLinkToken = useCreateLinkToken();
  const createSession = useCreateCheckoutSession();
  const getPortfolio = useGetCheckoutPortfolio();
  const storeReturnToken = useStoreReturnToken();
  const clearReturnToken = useClearReturnToken();
  const { data: returnToken } = useGetReturnToken();

  // Smart routing lets Mesh pick and auto-convert the funding asset. Without
  // it, the demo requires the shopper to manually choose which balance to
  // pay with before they can proceed.
  const canPay = enableSmartRouting || Boolean(selectedAsset);

  const handlePayClick = async () => {
    sessionStartedRef.current = false;
    setState({ type: "minting" });
    try {
      let data = await createLinkToken.mutateAsync({
        data: { enableSmartFunding: enableSmartRouting },
      });
      
      // Check expiry - > 9 minutes
      const issued = new Date(data.issuedAt).getTime();
      const elapsedMinutes = (Date.now() - issued) / 1000 / 60;
      
      if (elapsedMinutes > 9) {
        setState({ type: "minting" }); // Refreshing...
        data = await createLinkToken.mutateAsync({
          data: { enableSmartFunding: enableSmartRouting },
        });
      }
      
      setState({ 
        type: "connecting", 
        transactionId: data.transactionId, 
        linkToken: data.linkToken, 
        issuedAt: data.issuedAt 
      });
      
      // A previously connected exchange's Mesh Managed Token (if any) lets
      // returning users skip re-linking their account in the Link UI.
      const accessTokens = returnToken?.tokenId && returnToken.brokerType
        ? [{
            accessToken: returnToken.tokenId,
            brokerType: returnToken.brokerType,
            brokerName: "",
            accountId: "",
            accountName: "",
          }]
        : undefined;

      // @ts-expect-error -- loaded from a CDN URL at runtime, no local type declarations
      const { createLink } = await import(/* @vite-ignore */ 'https://esm.sh/@meshconnect/web-link-sdk@3');
      const connection = createLink({
        renderType: 'overlay',
        theme: 'system',
        displayFiatCurrency: 'USD',
        accessTokens,
        onIntegrationConnected: (payload: any) => {
          sessionStartedRef.current = true;
          const accountToken = payload.accessToken.accountTokens[0];
          const accessToken = accountToken.accessToken;
          const brokerType = payload.accessToken.brokerType;

          // Store the stable tokenId (not the raw accessToken) so future
          // visits can pass it back into Link and skip re-authentication.
          if (accountToken.tokenId) {
            storeReturnToken.mutate(
              { data: { tokenId: accountToken.tokenId, brokerType } },
              {
                onSuccess: () => {
                  queryClient.invalidateQueries({
                    queryKey: getGetReturnTokenQueryKey(),
                  });
                },
              },
            );
          }

          createSession.mutate(
            { data: { transactionId: data.transactionId, accessToken, brokerType } },
            {
              onSuccess: () => {
                setState({ type: "pending", transactionId: data.transactionId });
              },
              onError: () => {
                setState({ type: "error", error: "Failed to create checkout session." });
              }
            }
          );
        },
        onTransferFinished: () => {},
        onExit: (err: unknown) => {
          if (err) {
            setState({ type: "error", error: "Connection closed unexpectedly." });
          } else {
            if (sessionStartedRef.current) {
              setShowExitReminder(true);
            }
            setState((prev) => (prev.type === "connecting" ? { type: "idle" } : prev));
          }
        }
      });
      
      connection.openLink(data.linkToken);
    } catch (err) {
      setState({ type: "error", error: "Failed to initialize payment connection." });
    }
  };

  const isPending = state.type === "pending";
  const currentTxId = state.type === "pending" ? state.transactionId : "";
  
  const { data: transferStatus } = useGetTransferStatus(currentTxId, {
    query: {
      enabled: isPending && currentTxId !== "",
      refetchInterval: 2500,
      queryKey: getGetTransferStatusQueryKey(currentTxId),
    }
  });

  useEffect(() => {
    if (isPending && transferStatus) {
      if (transferStatus.status === "Succeeded") {
        setState({ type: "fetching_portfolio", transactionId: currentTxId });
        getPortfolio.mutate(
          { transactionId: currentTxId },
          {
            onSuccess: (portfolio) => {
              setState({ type: "portfolio", transactionId: currentTxId, result: portfolio });
            },
            onError: () => {
              setState({ type: "error", error: "Payment succeeded but failed to fetch portfolio." });
            }
          }
        );
      } else if (transferStatus.status === "Failed" || transferStatus.status.startsWith("Refund")) {
        setState({ type: "error", error: `Transfer status: ${transferStatus.status}` });
      }
    }
  }, [isPending, transferStatus, currentTxId, getPortfolio]);

  function renderCheckoutArea() {
    switch (state.type) {
      case "idle":
        return (
          <div className="space-y-4 animate-in fade-in slide-in-from-bottom-4 duration-500">
             <div className="flex items-start space-x-3 border border-border rounded-xl p-4 bg-card/40">
               <Checkbox
                 id="smart-routing"
                 checked={enableSmartRouting}
                 onCheckedChange={(checked) => {
                   const next = checked === true;
                   setEnableSmartRouting(next);
                   if (next) {
                     setSelectedAsset(undefined);
                   }
                 }}
                 data-testid="checkbox-smart-routing"
                 className="mt-0.5"
               />
               <div className="space-y-1">
                 <Label htmlFor="smart-routing" className="text-sm font-medium text-white cursor-pointer">
                   Enable smart routing
                 </Label>
                 <p className="text-xs text-muted-foreground font-mono leading-relaxed">
                   Check box to allow Mesh auto-convert other assets you hold to USDC (if needed) for a seamless checkout.
                 </p>
               </div>
             </div>
             {!enableSmartRouting && (
               <div className="space-y-2 border border-border rounded-xl p-4 bg-card/40 animate-in fade-in slide-in-from-top-2 duration-300">
                 <Label htmlFor="manual-balance" className="text-sm font-medium text-white">
                   Select balance to pay with
                 </Label>
                 <p className="text-xs text-muted-foreground font-mono leading-relaxed">
                   Smart routing is off, so confirm which balance you'll pay from before connecting (illustrative in this sandbox — Mesh still determines the actual funding source once your account is linked).
                 </p>
                 <Select value={selectedAsset} onValueChange={setSelectedAsset}>
                   <SelectTrigger id="manual-balance" data-testid="select-manual-balance">
                     <SelectValue placeholder="Choose a balance..." />
                   </SelectTrigger>
                   <SelectContent>
                     {MANUAL_BALANCE_OPTIONS.map((option) => (
                       <SelectItem key={option.value} value={option.value}>
                         {option.label}
                       </SelectItem>
                     ))}
                   </SelectContent>
                 </Select>
               </div>
             )}
             <Button
               onClick={handlePayClick}
               disabled={!canPay}
               size="lg"
               className="w-full text-lg h-14 font-bold uppercase tracking-wider rounded-xl overflow-hidden relative group"
               data-testid="button-pay-crypto"
             >
               <span className="absolute inset-0 bg-white/20 group-hover:bg-white/30 transition-colors pointer-events-none"></span>
               <span className="relative z-10 flex items-center space-x-2">
                 <Zap className="w-5 h-5 fill-current" />
                 <span>Buy with Crypto</span>
               </span>
             </Button>
          </div>
        );
        
      case "minting":
      case "connecting":
        return (
          <div className="space-y-4 animate-in fade-in duration-500 border border-border rounded-xl p-6 bg-card flex flex-col items-center justify-center text-center h-48 relative overflow-hidden" data-testid="status-connecting">
             <div className="absolute inset-0 bg-primary/5 animate-pulse" />
             <Loader2 className="w-10 h-10 animate-spin text-primary mb-4 relative z-10" />
             <p className="text-sm uppercase font-mono tracking-widest text-primary relative z-10">
               {state.type === "minting" ? "Initializing Session..." : "Connecting to Exchange..."}
             </p>
          </div>
        );
        
      case "pending":
        return (
          <div className="space-y-4 animate-in fade-in slide-in-from-bottom-4 duration-500" data-testid="status-payment">
             <div className="border border-border rounded-xl p-8 bg-card flex flex-col items-center justify-center text-center space-y-4 relative overflow-hidden min-h-48">
               <div className="absolute inset-0 bg-primary/5 animate-pulse" />
               
               <div className="relative z-10 flex flex-col items-center w-full">
                 {transferStatus?.status === "Succeeded" ? (
                   <CheckCircle2 className="w-12 h-12 text-primary mb-4" />
                 ) : (
                   <Loader2 className="w-12 h-12 animate-spin text-primary mb-4" />
                 )}
                 <h3 className="text-xl font-bold text-white uppercase tracking-wider mb-2">
                   {transferStatus?.status === "Succeeded" ? "Payment Complete" : "Awaiting Transfer"}
                 </h3>
                 <div className="flex items-center space-x-2 bg-background/80 rounded-full px-4 py-2 border border-border">
                   <span className="relative flex h-2 w-2">
                     {transferStatus?.status !== "Succeeded" && <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-primary opacity-75"></span>}
                     <span className="relative inline-flex rounded-full h-2 w-2 bg-primary"></span>
                   </span>
                   <span className="text-sm font-mono text-primary font-semibold uppercase tracking-wider">
                     {transferStatus?.status === "NotStarted" || !transferStatus?.status ? "Not Yet Started" : transferStatus.status}
                   </span>
                 </div>
                 
                 {transferStatus?.txHash && (
                   <a 
                     href={transferStatus.infoUrl ?? `https://etherscan.io/tx/${transferStatus.txHash}`} 
                     target="_blank" 
                     rel="noopener noreferrer"
                     className="mt-6 flex items-center space-x-2 text-xs font-mono text-muted-foreground hover:text-primary transition-colors border border-border px-4 py-2 rounded-lg bg-background/50 hover:bg-background group w-full justify-center"
                     data-testid="link-tx-hash"
                   >
                     <span>TX: {transferStatus.txHash.slice(0,8)}...{transferStatus.txHash.slice(-6)}</span>
                     <ExternalLink className="w-3.5 h-3.5 opacity-50 group-hover:opacity-100 transition-opacity" />
                   </a>
                 )}
               </div>
             </div>
          </div>
        );
        
      case "fetching_portfolio":
        return (
          <div className="space-y-4 animate-in fade-in slide-in-from-bottom-4 duration-500" data-testid="status-payment">
             <div className="border border-border rounded-xl p-8 bg-card flex flex-col items-center justify-center text-center space-y-4 relative overflow-hidden min-h-48">
               <div className="absolute inset-0 bg-primary/5 animate-pulse" />
               <div className="relative z-10 flex flex-col items-center w-full">
                 <CheckCircle2 className="w-12 h-12 text-primary mb-4" />
                 <h3 className="text-xl font-bold text-white uppercase tracking-wider mb-2">
                   Payment Complete
                 </h3>
                 <div className="flex items-center space-x-2 bg-background/80 rounded-full px-4 py-2 border border-border">
                   <Loader2 className="w-4 h-4 animate-spin text-primary" />
                   <span className="text-sm font-mono text-primary font-semibold uppercase tracking-wider">
                     Reading Portfolio...
                   </span>
                 </div>
               </div>
             </div>
          </div>
        );
        
      case "portfolio":
        return (
          <div className="space-y-4 animate-in zoom-in-95 duration-500" data-testid="status-portfolio">
             <div className="border border-border rounded-xl p-6 bg-card relative overflow-hidden">
                <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-transparent via-primary to-transparent opacity-50"></div>
                
                <div className="flex items-center space-x-4 mb-6 border-b border-border pb-6">
                  <div className="bg-primary/10 p-3 rounded-full">
                    <CheckCircle2 className="w-8 h-8 text-primary" />
                  </div>
                  <div>
                    <h3 className="text-xl font-bold text-white uppercase tracking-wider">Order Confirmed</h3>
                    <p className="text-sm font-mono text-primary">Your sneaker is secured.</p>
                  </div>
                </div>
                
                <div className="space-y-4">
                   <h4 className="text-xs uppercase tracking-widest text-muted-foreground font-mono flex items-center">
                     <span className="w-2 h-2 rounded-full bg-primary mr-2"></span>
                     Other Available Balance • {state.result.institutionName}
                   </h4>
                   
                   <div className="text-4xl font-bold text-white font-mono border border-border p-6 rounded-xl bg-background/50 flex justify-between items-center relative shadow-inner">
                     <span className="text-muted-foreground/50 text-xl">Total</span>
                     <span className="text-primary tracking-tighter">${state.result.totalValue.toLocaleString(undefined, {minimumFractionDigits: 2, maximumFractionDigits: 2})}</span>
                   </div>
                   
                   <div className="pt-4">
                     <Table>
                       <TableHeader>
                         <TableRow className="border-border hover:bg-transparent">
                           <TableHead className="font-mono text-xs uppercase tracking-widest text-muted-foreground h-10">Asset</TableHead>
                           <TableHead className="font-mono text-xs uppercase tracking-widest text-muted-foreground h-10 text-right">Qty</TableHead>
                           <TableHead className="font-mono text-xs uppercase tracking-widest text-muted-foreground h-10 text-right">Value</TableHead>
                         </TableRow>
                       </TableHeader>
                       <TableBody>
                         {state.result.positions.map((pos, i) => (
                           <TableRow key={i} className="border-border hover:bg-white/5 transition-colors">
                             <TableCell className="font-bold text-white text-base">{pos.symbol}</TableCell>
                             <TableCell className="text-right font-mono text-muted-foreground">{pos.amount.toLocaleString(undefined, {maximumFractionDigits: 4})}</TableCell>
                             <TableCell className="text-right font-mono text-white">${pos.marketValue.toLocaleString(undefined, {minimumFractionDigits: 2, maximumFractionDigits: 2})}</TableCell>
                           </TableRow>
                         ))}
                       </TableBody>
                     </Table>
                   </div>
                </div>
                
                <Button 
                  variant="outline" 
                  className="w-full mt-8 h-12 uppercase tracking-widest font-mono text-xs hover:bg-primary hover:text-black border-border transition-colors"
                  onClick={handlePayClick}
                  data-testid="button-reset-demo"
                >
                  Buy Again
                  {returnToken?.tokenId ? (
                    <span className="ml-2 normal-case tracking-normal text-primary/70">(one-click)</span>
                  ) : null}
                </Button>
             </div>
          </div>
        );
        
      case "error":
        return (
          <div className="space-y-4 animate-in fade-in slide-in-from-bottom-4 duration-500" data-testid="status-error">
             <div className="border border-destructive/30 rounded-xl p-8 bg-destructive/10 text-center flex flex-col items-center">
               <div className="bg-destructive/20 p-4 rounded-full mb-4">
                 <XCircle className="w-12 h-12 text-destructive" />
               </div>
               <h3 className="text-xl font-bold text-white uppercase tracking-wider mb-2">Transfer Failed</h3>
               <p className="text-sm font-mono text-destructive/80 mb-8">{state.error}</p>
               
               <Button 
                 onClick={() => setState({ type: "idle" })}
                 className="w-full h-14 font-bold uppercase tracking-wider rounded-xl bg-white text-black hover:bg-white/90 transition-colors"
                 data-testid="button-try-again"
               >
                 Try Again
               </Button>
             </div>
          </div>
        );
    }
  }

  return (
    <div className="min-h-[100dvh] bg-background text-foreground flex items-center justify-center p-4 md:p-8 selection:bg-primary selection:text-primary-foreground font-sans relative overflow-hidden">
      {/* Background decoration */}
      <div className="absolute top-0 left-0 w-full h-[50vh] bg-gradient-to-b from-primary/5 to-transparent pointer-events-none" />
      <div className="absolute top-1/4 -right-1/4 w-[50vw] h-[50vh] bg-primary/5 blur-[120px] rounded-full pointer-events-none" />
      
      <div className="w-full max-w-6xl grid grid-cols-1 lg:grid-cols-[1.2fr_1fr] gap-8 lg:gap-16 items-center relative z-10">
        
        {/* Product Image Side */}
        <div className="relative group w-full max-w-2xl mx-auto">
           <div className="absolute inset-0 bg-primary/20 blur-3xl rounded-full scale-[0.8] opacity-0 group-hover:opacity-100 transition-opacity duration-1000 pointer-events-none" />
           <div className="relative rounded-3xl overflow-hidden border border-border bg-card shadow-2xl aspect-square flex items-center justify-center">
              <img 
                src={aj1Image} 
                alt="Nike Air Jordan 1 (Kids)" 
                className="w-full h-full object-cover transition-transform duration-1000 group-hover:scale-105" 
                data-testid="img-product"
              />
              <div className="absolute inset-0 ring-1 ring-inset ring-white/10 rounded-3xl pointer-events-none"></div>
           </div>
        </div>
        
        {/* Details / Checkout Side */}
        <div className="flex flex-col space-y-10 w-full max-w-lg mx-auto lg:mx-0">
          
          {/* Header */}
          <div className="space-y-4">
            <h1 className="text-5xl lg:text-7xl font-bold tracking-tighter text-white uppercase leading-[0.9]" style={{ fontFamily: 'Space Grotesk' }}>
              Air Jordan 1 <span className="text-primary block mt-1">Kids</span>
            </h1>
            <p className="text-muted-foreground text-sm lg:text-base uppercase tracking-[0.2em] font-mono flex items-center">
              <span className="w-2 h-2 rounded-full bg-primary mr-3 animate-pulse"></span>
              Limited Drop • Buy with crypto, safely
            </p>
          </div>
          
          {/* Price Block */}
          <div className="flex items-end space-x-6 border-l-4 border-primary pl-6 py-2">
            <div className="text-6xl font-bold text-white tracking-tighter leading-none" data-testid="text-price-crypto">50 <span className="text-3xl text-muted-foreground">USDC</span></div>
            <div className="text-xl text-muted-foreground font-mono mb-1 tracking-wider" data-testid="text-price-fiat">≈ $50.00</div>
          </div>
          
          {/* Destination Address Hint */}
          <div className="bg-card/40 border border-border rounded-2xl p-6 space-y-4 backdrop-blur-xl shadow-xl">
             <div className="text-xs uppercase tracking-widest text-muted-foreground font-mono flex items-center justify-between">
               <span>Payment Info</span>
               <Zap className="w-4 h-4 text-primary opacity-50" />
             </div>
             
             <div className="grid grid-cols-2 gap-6 text-sm font-mono">
               <div>
                 <span className="text-muted-foreground/60 text-xs block mb-1">Network</span> 
                 <span className="text-white font-medium">Ethereum</span>
               </div>
               <div>
                 <span className="text-muted-foreground/60 text-xs block mb-1">Asset</span> 
                 <span className="text-white font-medium">USDC</span>
               </div>
               <div className="col-span-2 bg-background/50 border border-border/50 rounded-lg p-3">
                 <span className="text-muted-foreground/60 text-xs block mb-1">Destination Address</span> 
                 <span className="text-primary break-all text-xs tracking-wider" data-testid="text-destination-address">
                   0x0Ff0000f0A0f0000F0F000000000ffFf00f0F0f0
                 </span>
               </div>
             </div>
          </div>
          
          {/* Dynamic Checkout Area */}
          <div className="pt-2 space-y-4">
             {renderCheckoutArea()}
             <p className="text-xs font-mono text-muted-foreground/70 text-center">
               Only Coinbase and Binance are live in this sandbox demo — other exchanges shown by Mesh Link are pending support.
             </p>
          </div>

          <div className="flex justify-end">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => clearReturnToken.mutate(undefined, {
                onSuccess: () => {
                  queryClient.invalidateQueries({ queryKey: getGetReturnTokenQueryKey() });
                },
              })}
              disabled={!returnToken?.tokenId || clearReturnToken.isPending}
              className="text-xs font-mono text-muted-foreground/60 hover:text-primary"
              data-testid="button-clear-return-token"
            >
              <RotateCcw className="w-3.5 h-3.5 mr-1.5" />
              Clear access token
            </Button>
          </div>
          
        </div>
      </div>

      <AlertDialog open={showExitReminder} onOpenChange={setShowExitReminder}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Keep an eye on your transaction</AlertDialogTitle>
            <AlertDialogDescription>
              Your payment is not confirmed yet. Please keep track of the transaction status below — it will only be marked as paid once the transfer is confirmed successful.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogAction onClick={() => setShowExitReminder(false)}>Got it</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
